"""Convert daily CSV exports into aggregate monitoring reports."""

import argparse
import csv
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener


IMPORT = Path(__file__).resolve().parent
DATA = IMPORT.parents[2] / "data"
INBOX = IMPORT / "inbox"
MANIFEST_URL = "https://cdn.detik.net.id/analytic-model/config/production/index.json"
DATE_FOLDER = re.compile(r"\d{2}-\d{2}-\d{4}")
RAW_FILENAME = re.compile(r"(\d{2}-\d{2}-\d{4})_(.+)_Raw-Data\.csv")


def csv_path(directory, sheet):
    return directory / "{} Raw Data - {}.csv".format(directory.name, sheet)


def matching_rows(directory, sheet, fields, name, optional=()):
    path = csv_path(directory, sheet)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        columns = {header.strip().casefold(): header for header in (reader.fieldnames or [])}
        missing = [field for field in fields if field.casefold() not in columns]
        if missing:
            raise ValueError("{} is missing columns: {}".format(path.name, ", ".join(missing)))
        selected = (*fields, *(field for field in optional if field.casefold() in columns))
        for raw in reader:
            if None in raw or any(value is None for value in raw.values()):
                raise ValueError("{} has an invalid row at line {}.".format(path.name, reader.line_num))
            row = {field: raw[columns[field.casefold()]].strip() for field in selected}
            if row["Experiment ID"] == name:
                yield row


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def cdn_json(url):
    with build_opener(NoRedirect()).open(url, timeout=5) as response:
        return json.load(response)


def load_experiment(name, with_events=False):
    override = os.environ.get("MONITORING_CDN_EXPERIMENT_URL")
    entry = None
    if override:
        url = override
    else:
        manifest = cdn_json(MANIFEST_URL)
        if manifest.get("schema_version") != 3:
            raise ValueError("Unsupported CDN manifest schema.")
        entry = exactly_one((row for row in manifest["experiments"]
                             if row["name"] == name and row["status"] == "active"), name)
        url = urljoin(MANIFEST_URL, entry["config_url"])

    location = urlsplit(url)
    if (location.scheme != "https" or location.netloc != "cdn.detik.net.id" or
            not re.fullmatch(r"/analytic-model/config/production/experiments/[A-Za-z0-9_-]+/v[A-Za-z0-9_.-]+\.json",
                             location.path) or location.query or location.fragment):
        raise ValueError("Expected a versioned production experiment URL on the CDN.")
    config = cdn_json(url)
    if config.get("schema_version") != 2 or config.get("name") != name or (
            entry and (entry["id"], entry["version"]) != (config["id"], config["version"])):
        raise ValueError("CDN config does not match the selected experiment.")
    experiment = {key: config[key] for key in ("id", "name", "version", "status", "target")}
    experiment["models"] = [dict(name=row["name"], weight=row["percentage"]) for row in config["models"]]
    experiment["eventKeys"] = [key for key, value in config["events"].items() if value["type"] == "experiment"]
    if not experiment["eventKeys"]:
        raise ValueError("The CDN config has no experiment placements.")
    return (experiment, config["events"]) if with_events else experiment


def apply_workbook_configuration(directory, experiment):
    name = experiment["name"]
    configuration = list(matching_rows(directory, "Configuration",
        ("Experiment ID", "Model", "Configured Weight", "Baseline"), name, optional=("Version",)))
    by_model = {row["Model"]: row for row in configuration}
    expected = {model["name"] for model in experiment["models"]}
    if set(by_model) != expected or len(by_model) != len(configuration):
        raise ValueError("Workbook models differ from the CDN config.")
    baselines = []
    for model in experiment["models"]:
        row = by_model[model["name"]]
        if row.get("Version") and row["Version"] != experiment["version"]:
            raise ValueError("Workbook version differs from the CDN config. Use the correct versioned CDN URL.")
        weight = row["Configured Weight"]
        try:
            percent = Decimal(weight.rstrip("%")) * (1 if weight.endswith("%") else 100)
        except InvalidOperation:
            raise ValueError("Invalid workbook model weight.")
        if percent != Decimal(str(model["weight"])):
            raise ValueError("Workbook model weights differ from the CDN config.")
        if row["Baseline"].casefold() == "yes":
            baselines.append(model["name"])
    if len(baselines) > 1:
        raise ValueError("Expected at most one workbook baseline model.")
    if baselines:
        return dict(experiment, baseline=dict(model=baselines[0], label="Comparison baseline"))
    return experiment


def whole_number(value):
    if not re.fullmatch(r"\d+(?:\.0+)?", value):
        raise ValueError("Expected nonnegative integer values for hours and counts.")
    number = int(value.partition(".")[0])
    if number > 2**53 - 1:
        raise ValueError("Count exceeds the dashboard's safe integer range.")
    return number


def row_date(value):
    for pattern in ("%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(value, pattern).date()
        except ValueError:
            continue
    raise ValueError("Invalid date in Daily Exposure Share.")


def source_checksum(paths):
    digest = hashlib.sha256()
    for path in sorted(paths):
        with path.open("rb") as stream:
            file_digest = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                file_digest.update(chunk)
        digest.update(path.name.encode("utf-8") + b"\0" + file_digest.digest())
    return digest.hexdigest()


def exactly_one(rows, label):
    rows = list(rows)
    if len(rows) != 1:
        raise ValueError("Expected one matching row for {}.".format(label))
    return rows[0]


def event_counts(row):
    return dict(impressions=whole_number(row["Impressions"]), clicks=whole_number(row["Clicks"]))


def hourly_counts(directory, name, day, model_totals, placements):
    sheet = "Daily & hourly Recommendation CTR"
    if not csv_path(directory, sheet).is_file():
        return []
    models = {row["name"] for row in model_totals}
    placement_pairs = {(row["eventKey"], row["model"]) for row in placements}
    counts = {}
    by_placement = False
    rows = matching_rows(directory, sheet, ("Date & Time", "Experiment ID", "Model", "Impressions", "Clicks"),
                         name, optional=("Placements",))
    for row in rows:
        model = row["Model"]
        if model not in models:
            continue
        by_placement = "Placements" in row
        placement = row.get("Placements")
        if by_placement and (placement, model) not in placement_pairs:
            raise ValueError("Unknown hourly placement for model {}: {!r}.".format(model, placement))
        value = row["Date & Time"]
        try:
            timestamp = datetime.strptime(value, "%m/%d/%Y %H:%M:%S")
        except ValueError:
            timestamp = datetime.strptime(value.replace("T", " "), "%Y-%m-%d %H:%M:%S")
        key = (timestamp.hour, placement, model)
        if timestamp.date() != day or timestamp.minute or timestamp.second or key in counts:
            raise ValueError("Hourly CTR must have unique WIB hours per placement and model on the folder date.")
        counts[key] = event_counts(row)
    if not counts:
        return []
    expected = placements if by_placement else model_totals
    for row in expected:
        placement = row.get("eventKey")
        model = row["model"] if by_placement else row["name"]
        for metric in ("impressions", "clicks"):
            total = sum(values[metric] for (_, key, variant), values in counts.items()
                        if (key, variant) == (placement, model))
            if total != row[metric]:
                raise ValueError("Hourly {} do not reconcile for {} / {}.".format(metric, placement, model))

    midnight_utc = datetime.combine(day, datetime.min.time()) - timedelta(hours=7)
    return [
        dict(bucketStart=(midnight_utc + timedelta(hours=hour)).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
             placements=[dict(model=model, **({"eventKey": placement} if placement is not None else {}),
                              **counts.get((hour, placement, model), dict(impressions=0, clicks=0)))
                         for placement, model in (
                             (row["eventKey"], row["model"]) if by_placement else (None, row["name"])
                             for row in expected
                         )])
        for hour in range(24)
    ]


def convert(directory, day, experiment):
    experiment = apply_workbook_configuration(directory, experiment)
    name = experiment["name"]
    models = [model["name"] for model in experiment["models"]]
    pairs = [(key, model) for key in experiment["eventKeys"] for model in models]
    summary = exactly_one(matching_rows(directory, "Summary",
        ("Experiment ID", "Exposed User", "Total Impressions", "Total Clicks"), name), "Summary")
    exposed_users = whole_number(summary["Exposed User"])
    daily = exactly_one(matching_rows(directory, "Daily Exposure Share",
        ("Date", "Experiment ID", "Total Exposed User", *models), name), "Daily Exposure Share")
    if row_date(daily["Date"]) != day:
        raise ValueError("Daily Exposure Share date differs from the folder date.")
    if whole_number(daily["Total Exposed User"]) != exposed_users:
        raise ValueError("Exposed users differ between Summary and Daily Exposure Share.")

    overview = list(matching_rows(directory, "Modal Overview",
        ("Experiment ID", "Model", "Exposed User", "Impressions", "Clicks"), name))
    comparison = list(matching_rows(directory, "User Engagement & Media Impact",
        ("Experiment ID", "Placement", "Model", "Exposed User", "Impressions", "Clicks"), name))
    model_totals = []
    for model in models:
        row = exactly_one((item for item in overview if item["Model"] == model), model)
        users = whole_number(row["Exposed User"])
        if whole_number(daily[model]) != users:
            raise ValueError("Exposed users differ between Modal Overview and Daily Exposure Share for {}.".format(model))
        model_totals.append(dict(name=model, exposedUsers=users, **event_counts(row)))

    placements = []
    for key, model in pairs:
        row = exactly_one((item for item in comparison if
            (item["Placement"], item["Model"]) == (key, model)), "{} / {}".format(key, model))
        placements.append(dict(eventKey=key, model=model, exposedUsers=whole_number(row["Exposed User"]),
                               **event_counts(row)))
    for model in model_totals:
        for metric in ("impressions", "clicks"):
            if model[metric] != sum(row[metric] for row in placements if row["model"] == model["name"]):
                raise ValueError("Model and placement {} do not reconcile for {}.".format(metric, model["name"]))
    for summary_key, metric in (("Total Impressions", "impressions"), ("Total Clicks", "clicks")):
        if whole_number(summary[summary_key]) != sum(event_counts(row)[metric] for row in comparison):
            raise ValueError("Summary and all-placement {} do not reconcile.".format(metric))
    hourly = hourly_counts(directory, name, day, model_totals, placements)

    day_string = day.isoformat()
    return dict(
        schemaVersion=1, experimentName=name,
        configVersion=experiment["version"], scope="experiment_placements", experiment=experiment,
        startDate=day_string, endDate=day_string, sourceChecksum=source_checksum(directory.glob(directory.name + " Raw Data - *.csv")),
        counts=dict(
            period=dict(startDate=day_string, endDate=day_string),
            exposedUsers=exposed_users, models=model_totals, placements=placements, hourly=hourly,
            daily=[dict(date=day_string, exposedUsers=exposed_users, placements=placements,
                        models=[dict(name=model["name"], exposedUsers=model["exposedUsers"]) for model in model_totals])],
        ),
    )


def convert_raw(path, day, experiment, events):
    name = experiment["name"]
    models = [model["name"] for model in experiment["models"]]
    pairs = [(key, model) for key in experiment["eventKeys"] for model in models]
    tracking = {}
    for key in experiment["eventKeys"]:
        for model in models:
            code = events[key]["models"][model]["tracking_rec"]
            if not code or (key, code) in tracking:
                raise ValueError("An experiment placement needs distinct tracking codes for its models.")
            tracking[key, code] = model
    non_model_codes = set()
    for key, event in events.items():
        other = event if event["type"] == "static" else event.get("unassigned")
        if other and other.get("tracking_rec"):
            pair = (key, other["tracking_rec"])
            if pair in tracking:
                raise ValueError("A fallback code overlaps a configured model tracking code.")
            non_model_codes.add(pair)

    required = {"event_date", "event_hour", "visitor_id", "experiment_id", "variant_id",
                "channel_id", "placement", "impressions", "click_events"}
    audience = set()
    model_users = defaultdict(set)
    placement_users = defaultdict(set)
    impressions, clicks = Counter(), Counter()
    matched = False
    day_string = day.isoformat()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        headers = reader.fieldnames or []
        if not required.issubset(headers) or len(set(headers)) != len(headers):
            raise ValueError("Raw CSV needs the documented Raw Data columns with unique headers.")
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise ValueError("Invalid CSV row at line {}.".format(reader.line_num))
            if row["event_date"] != day_string:
                raise ValueError("CSV event_date differs from the requested date at line {}.".format(reader.line_num))
            if row["experiment_id"] != name:
                continue
            matched = True
            hour = whole_number(row["event_hour"])
            shows = whole_number(row["impressions"])
            click_events = whole_number(row["click_events"])
            if hour > 23:
                raise ValueError("Expected a WIB hour between 0 and 23.")
            key = row["placement"]
            attribution = key, row["variant_id"]
            model = tracking.get(attribution)
            if model is None and attribution not in non_model_codes:
                raise ValueError("Unmapped placement/tracking code at line {}.".format(reader.line_num))
            visitor = row["visitor_id"]
            if shows and visitor.strip():
                audience.add(visitor)
                if model is not None:
                    model_users[model].add(visitor)
                    placement_users[key, model].add(visitor)
            if model is not None:
                impressions[hour, key, model] += shows
                clicks[hour, key, model] += click_events
    if not matched:
        raise ValueError("Raw CSV has no rows for the requested experiment.")

    midnight_utc = datetime.combine(day, datetime.min.time()) - timedelta(hours=7)
    hourly = [
        dict(bucketStart=(midnight_utc + timedelta(hours=hour)).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
             placements=[dict(eventKey=key, model=model, impressions=impressions[hour, key, model],
                              clicks=clicks[hour, key, model]) for key, model in pairs])
        for hour in range(24)
    ]
    placements = [
        dict(eventKey=key, model=model, exposedUsers=len(placement_users[key, model]),
             impressions=sum(impressions[hour, key, model] for hour in range(24)),
             clicks=sum(clicks[hour, key, model] for hour in range(24)))
        for key, model in pairs
    ]
    model_totals = [
        dict(name=model, exposedUsers=len(model_users[model]),
             impressions=sum(row["impressions"] for row in placements if row["model"] == model),
             clicks=sum(row["clicks"] for row in placements if row["model"] == model))
        for model in models
    ]
    return dict(
        schemaVersion=1, experimentName=name, configVersion=experiment["version"],
        scope="experiment_placements", experiment=experiment, startDate=day_string, endDate=day_string,
        sourceChecksum=source_checksum([path]),
        counts=dict(
            period=dict(startDate=day_string, endDate=day_string), exposedUsers=len(audience),
            models=model_totals, placements=placements, hourly=hourly,
            daily=[dict(date=day_string, exposedUsers=len(audience), placements=placements,
                        models=[dict(name=model, exposedUsers=len(model_users[model])) for model in models])]
        )
    )


def run_import(*args):
    command = [os.environ.get("npm_node_execpath") or "node", str(IMPORT / "import-monitoring-report.js"), *args]
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    if result.returncode:
        raise ValueError(result.stderr.strip() or "Monitoring importer failed.")
    return json.loads(result.stdout)


def process_raw(path, date_check, apply, configs):
    match = RAW_FILENAME.fullmatch(path.name)
    if not match or not match[2].strip() or match[2] != match[2].strip():
        raise ValueError("Name the CSV DD-MM-YYYY_ExperimentName_Raw-Data.csv.")
    date_label, name = match.groups()
    day = datetime.strptime(date_label, "%d-%m-%Y").date()
    if date_check is not None and day.isoformat() != date_check:
        raise ValueError("--date must equal the filename's WIB date in YYYY-MM-DD format.")

    # The filename has no version. An existing daily report for this exact name is enough to skip it.
    if run_import("--check-day", name, day.isoformat())["exists"]:
        return dict(status="already exists", experimentName=name, startDate=day.isoformat())

    if name not in configs:
        experiment, events = load_experiment(name, with_events=True)
        baseline = os.environ.get("MONITORING_BASELINE_MODEL")
        if baseline:
            if baseline not in {model["name"] for model in experiment["models"]}:
                raise ValueError("MONITORING_BASELINE_MODEL must name a configured model.")
            experiment["baseline"] = dict(model=baseline, label="Comparison baseline")
        configs[name] = experiment, events
    experiment, events = configs[name]
    report = convert_raw(path, day, experiment, events)
    destination = (INBOX / "raw" / ("experiment-" + quote(name, safe=""))
                   / ("version-" + quote(experiment["version"], safe="")))
    destination.mkdir(parents=True, exist_ok=True)
    output = destination / ("monitoring-{}.json".format(day.isoformat()))
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=str(destination), suffix=".tmp") as pending:
        json.dump(report, pending, ensure_ascii=False, indent=2)
        pending.flush()
        try:
            os.link(pending.name, output)
        except FileExistsError:
            if json.loads(output.read_text(encoding="utf-8")) != report:
                raise ValueError("The inbox already contains a different report for this day. Review it before replacing it.")
    return run_import(str(output), *(["--apply"] if apply else []))


def raw_main(args):
    parser = argparse.ArgumentParser(description="Convert and import private Raw Data CSVs.")
    parser.add_argument("raw", type=Path, metavar="CSV_OR_FOLDER")
    parser.add_argument("--date", help="Optional WIB date check for one file in YYYY-MM-DD format")
    parser.add_argument("--apply", action="store_true", help="Create missing reports in Elasticsearch")
    options = parser.parse_args(args)
    try:
        if options.raw.is_dir():
            if options.date is not None:
                raise ValueError("--date applies only to a single CSV.")
            paths = sorted(path for path in options.raw.iterdir()
                           if not path.is_symlink() and path.is_file() and path.suffix.lower() == ".csv")
        elif options.raw.is_file():
            paths = [options.raw]
        else:
            raise ValueError("Provide an existing raw CSV or a folder containing CSV files.")
    except (ValueError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1

    configs = {}
    summary = dict(created=0, skipped=0, failed=0, ready=0)
    status_keys = {"created": "created", "already exists": "skipped", "ready to create (dry run)": "ready"}
    for path in paths:
        try:
            result = process_raw(path, options.date, options.apply, configs)
            summary[status_keys[result["status"]]] += 1
            print(json.dumps(dict(file=path.name, **result)))
        except (ValueError, OSError, KeyError, csv.Error) as error:
            summary["failed"] += 1
            print(json.dumps(dict(file=path.name, status="failed", error=str(error))), file=sys.stderr)
    print(json.dumps(dict(files=len(paths), **summary)))
    return int(summary["failed"] > 0)


def main():
    experiment = None
    INBOX.mkdir(parents=True, exist_ok=True)
    summary = dict(converted=0, skipped=0, failed=0)
    folders = (path for path in DATA.iterdir() if path.is_dir() and DATE_FOLDER.fullmatch(path.name))
    for source in sorted(folders):
        try:
            day = datetime.strptime(source.name, "%d-%m-%Y").date()
            output = INBOX / ("monitoring-{}.json".format(day.isoformat()))
            if output.exists():
                summary["skipped"] += 1
                print("{}: already converted".format(source.name))
                continue
            if experiment is None:
                experiment = load_experiment(os.environ.get("MONITORING_EXPERIMENT_NAME", "Rekomendasi"))
            report = convert(source, day, experiment)
            payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
            with output.open("x", encoding="utf-8") as stream:
                stream.write(payload)
            summary["converted"] += 1
            print("{}: created {}".format(source.name, output.name))
        except FileExistsError:
            summary["skipped"] += 1
            print("{}: already converted".format(source.name))
        except (ValueError, OSError, KeyError, csv.Error) as error:
            summary["failed"] += 1
            print("{}: {}".format(source.name, error), file=sys.stderr)
    print(json.dumps(summary))
    return int(summary["failed"] > 0)


if __name__ == "__main__":
    sys.exit(raw_main(sys.argv[2:]) if sys.argv[1:2] == ["raw"] else main())
