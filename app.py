"""远程上岗排班工具的 Flask + SQLite 数据服务。"""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Iterator

from flask import Flask, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "data" / "cafe_roster.sqlite3"
STATIC = ROOT / "static"
app = Flask(__name__, static_folder=str(STATIC), static_url_path="/static")


EMPLOYEES = [
    ("E001", "林澈", "小澈", "机器人咖啡出品", 28, "08:00-12:00,14:00-20:00", "", "LC"),
    ("E002", "周宁", "宁宁", "机器人咖啡出品", 26, "09:00-13:00,16:00-20:00", "", "ZN"),
    ("E003", "许安", "安安", "机器人咖啡出品", 28, "08:00-12:00,13:00-17:00", "", "XA"),
    ("E004", "顾言", "言言", "机器人设备维护", 30, "10:00-14:00,16:00-20:00", "", "GY"),
    ("E005", "沈禾", "禾禾", "机器人咖啡出品", 26, "08:00-11:00,13:00-17:00", "", "SH"),
    ("E006", "陶然", "然然", "机器人咖啡出品", 28, "12:00-16:00,17:00-20:00", "", "TR"),
    ("E007", "白榆", "榆榆", "机器人咖啡出品", 25, "07:00-11:00,14:00-18:00", "", "BY"),
    ("E008", "陆遥", "遥遥", "机器人设备维护", 30, "09:00-13:00,16:00-20:00", "", "LY"),
    ("E009", "谢微", "微微", "机器人咖啡出品", 26, "11:00-15:00,17:00-20:00", "", "XW"),
    ("E010", "程闻", "闻闻", "机器人咖啡出品", 28, "08:00-10:00,12:00-16:00", "", "CW"),
    ("E011", "乔沐", "沐沐", "机器人咖啡出品", 25, "09:00-13:00,14:00-18:00", "", "QM"),
    ("E012", "韩星", "星星", "机器人设备维护", 30, "08:00-12:00,16:00-20:00", "", "HX"),
    ("E013", "叶岚", "岚岚", "机器人咖啡出品", 26, "10:00-14:00,15:00-19:00", "", "YL"),
    ("E014", "苏木", "木木", "机器人咖啡出品", 28, "07:00-12:00,13:00-17:00", "", "SM"),
    ("E015", "宋可", "可可", "机器人咖啡出品", 25, "11:00-15:00,16:00-20:00", "", "SK"),
    ("E016", "方圆", "圆圆", "机器人设备维护", 30, "08:00-12:00,13:00-17:00", "", "FY"),
    ("E017", "林夕", "夕夕", "机器人咖啡出品", 26, "09:00-13:00,16:00-20:00", "", "LX"),
    ("E018", "唐果", "果果", "机器人咖啡出品", 28, "12:00-16:00,17:00-20:00", "", "TG"),
    ("E019", "温言", "言言", "机器人咖啡出品", 25, "08:00-12:00,14:00-18:00", "", "WY"),
    ("E020", "夏禾", "禾禾", "机器人设备维护", 30, "10:00-14:00,16:00-20:00", "", "XH"),
]

SHIFT_TEMPLATES = [
    ("AM", "早班机器人咖啡出品", "08:00", "12:00", "机器人咖啡出品", 2),
    ("NOON", "午班机器人咖啡出品", "12:00", "16:00", "机器人咖啡出品", 2),
    ("PM", "晚班机器人设备维护", "16:00", "20:00", "机器人设备维护", 2),
    ("LATE", "晚班机器人咖啡出品", "17:00", "20:00", "机器人咖啡出品", 2),
]

TRAININGS = [
    ("T01", "机器人安全与急停", "基础", 18, "识别急停按钮、远程断联和客人安全距离"),
    ("T02", "无障碍服务沟通", "服务", 22, "使用尊重称呼、确认沟通偏好、给出可选择的帮助"),
    ("T03", "咖啡厅远程接单流程", "岗位", 26, "接单、复核、呼叫出品与交接班"),
    ("T04", "隐私与设备使用", "基础", 16, "只处理工作所需信息，离岗前完成设备锁定"),
]

# 演示用的 12 位已完成四门必修课员工。其余 8 位需要先培训，不能排班或计时。
DEMO_TRAINED_EMPLOYEES = {"E001", "E002", "E003", "E004", "E005", "E006", "E008", "E009", "E010", "E012", "E014", "E018"}
TRAINING_SEED_VERSION = "v2-12-trained"


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def seed_demo_training(db: sqlite3.Connection) -> None:
    version = db.execute("SELECT value FROM settings WHERE key='training_seed_version'").fetchone()
    if version and version[0] == TRAINING_SEED_VERSION:
        return
    db.execute("DELETE FROM training_checkins")
    stamped = datetime.now().isoformat(timespec="seconds")
    db.executemany(
        "INSERT INTO training_checkins(employee_id, training_id, completed_at) VALUES (?,?,?)",
        [(employee_id, training_id, stamped) for employee_id in DEMO_TRAINED_EMPLOYEES for training_id, *_ in TRAININGS],
    )
    db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('training_seed_version',?)", (TRAINING_SEED_VERSION,))


def init_db() -> None:
    with connect() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS employees (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, nickname TEXT NOT NULL,
                role TEXT NOT NULL, hourly_rate INTEGER NOT NULL, availability TEXT NOT NULL,
                accommodation TEXT NOT NULL, initials TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS trainings (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL,
                minutes INTEGER NOT NULL, detail TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS training_checkins (
                employee_id TEXT NOT NULL, training_id TEXT NOT NULL, completed_at TEXT NOT NULL,
                PRIMARY KEY(employee_id, training_id),
                FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(training_id) REFERENCES trainings(id)
            );
            CREATE TABLE IF NOT EXISTS schedule (
                id INTEGER PRIMARY KEY AUTOINCREMENT, work_date TEXT NOT NULL, shift_code TEXT NOT NULL,
                shift_name TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
                employee_id TEXT NOT NULL, role TEXT NOT NULL, UNIQUE(work_date, shift_code, employee_id),
                FOREIGN KEY(employee_id) REFERENCES employees(id)
            );
            CREATE TABLE IF NOT EXISTS work_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id TEXT NOT NULL, work_date TEXT NOT NULL,
                started_at TEXT NOT NULL, ended_at TEXT, seconds INTEGER NOT NULL DEFAULT 0,
                minutes INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'completed', FOREIGN KEY(employee_id) REFERENCES employees(id)
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY, value TEXT NOT NULL
            );
            """
        )
        session_columns = {row[1] for row in db.execute("PRAGMA table_info(work_sessions)")}
        if "seconds" not in session_columns:
            db.execute("ALTER TABLE work_sessions ADD COLUMN seconds INTEGER NOT NULL DEFAULT 0")
        for row in db.execute("SELECT id, started_at, ended_at, seconds FROM work_sessions WHERE ended_at IS NOT NULL AND seconds = 0"):
            started = datetime.fromisoformat(row[1])
            ended = datetime.fromisoformat(row[2])
            elapsed_seconds = max(0, round((ended - started).total_seconds()))
            db.execute("UPDATE work_sessions SET seconds = ? WHERE id = ?", (elapsed_seconds, row[0]))
        count = db.execute("SELECT COUNT(*) FROM employees").fetchone()[0]
        if not count:
            db.executemany("INSERT INTO employees VALUES (?,?,?,?,?,?,?,?)", EMPLOYEES)
            db.executemany("INSERT INTO trainings VALUES (?,?,?,?,?)", TRAININGS)
            db.executemany("INSERT INTO settings VALUES (?,?)", [("theme", "light"), ("large_text", "0"), ("selected_employee", "E001"), ("training_employee", "E001"), ("schedule_rotation", "0")])
        else:
            db.executemany("INSERT OR IGNORE INTO trainings VALUES (?,?,?,?,?)", TRAININGS)
            db.executemany("INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)", [("theme", "light"), ("large_text", "0"), ("selected_employee", "E001"), ("training_employee", "E001"), ("schedule_rotation", "0")])
        db.execute("UPDATE employees SET accommodation=''")
        db.execute("UPDATE employees SET role='机器人咖啡出品' WHERE role IN ('咖啡制作', '咖啡出品', '迎宾与点单', '备料与补给')")
        db.execute("UPDATE employees SET role='机器人设备维护' WHERE role IN ('机器人检查', '机器人巡检')")
        db.execute("UPDATE employees SET availability='08:00-12:00,14:00-20:00' WHERE id='E001' AND availability='08:00-12:00,14:00-18:00'")
        db.execute("UPDATE employees SET availability='09:00-13:00,16:00-20:00' WHERE id='E008' AND availability='09:00-12:00,15:00-19:00'")
        db.execute("UPDATE employees SET availability='07:00-12:00,13:00-17:00' WHERE id='E014' AND availability='07:00-11:00,12:00-15:00'")
        for code, name, *_ in SHIFT_TEMPLATES:
            db.execute("UPDATE schedule SET shift_name=? WHERE shift_code=?", (name, code))
        db.execute("UPDATE schedule SET role=(SELECT role FROM employees WHERE employees.id=schedule.employee_id)")
        seed_demo_training(db)
        today = date.today().isoformat()
        existing = db.execute("SELECT COUNT(*) FROM schedule WHERE work_date = ?", (today,)).fetchone()[0]
        if existing != sum(shift[-1] for shift in SHIFT_TEMPLATES):
            generate_schedule(db, today)
        demo = db.execute("SELECT COUNT(*) FROM work_sessions").fetchone()[0]
        if not demo:
            db.execute(
                "INSERT INTO work_sessions(employee_id, work_date, started_at, ended_at, seconds, minutes, status) VALUES (?,?,?,?,?,?,?)",
                ("E001", today, f"{today}T08:00:00", f"{today}T11:45:00", 13500, 225, "completed"),
            )
            db.execute(
                "INSERT INTO work_sessions(employee_id, work_date, started_at, ended_at, seconds, minutes, status) VALUES (?,?,?,?,?,?,?)",
                ("E003", today, f"{today}T08:00:00", f"{today}T11:30:00", 12600, 210, "completed"),
            )


def to_minutes(value: str) -> int:
    hour, minute = map(int, value.split(":"))
    return hour * 60 + minute


def parse_availability(value: str):
    result = []
    for pair in value.split(","):
        start, end = pair.split("-")
        result.append((to_minutes(start), to_minutes(end)))
    return result


def normalize_availability_slots(raw_slots) -> str:
    if not isinstance(raw_slots, list) or not 1 <= len(raw_slots) <= 3:
        raise ValueError("请提供 1 至 3 个工作时段")
    normalized = []
    for slot in raw_slots:
        if not isinstance(slot, dict):
            raise ValueError("工作时段格式不正确")
        start, end = str(slot.get("start", "")), str(slot.get("end", ""))
        if not (len(start) == 5 and len(end) == 5 and start[2] == ":" and end[2] == ":"):
            raise ValueError("工作时段必须使用 HH:MM 格式")
        try:
            start_minutes, end_minutes = to_minutes(start), to_minutes(end)
        except (ValueError, AttributeError):
            raise ValueError("工作时段必须使用 HH:MM 格式") from None
        if any(int(value[:2]) > 23 or int(value[3:]) > 59 for value in (start, end)):
            raise ValueError("工作时段必须使用 HH:MM 格式")
        if start_minutes >= end_minutes:
            raise ValueError("每个工作时段的结束时间必须晚于开始时间")
        normalized.append((start_minutes, end_minutes, start, end))
    normalized.sort(key=lambda item: item[0])
    if any(current[0] < previous[1] for previous, current in zip(normalized, normalized[1:])):
        raise ValueError("工作时段不能互相重叠")
    return ",".join(f"{start}-{end}" for _, _, start, end in normalized)


def is_available(availability: str, start: str, end: str) -> bool:
    start_m, end_m = to_minutes(start), to_minutes(end)
    return any(a <= start_m and end_m <= b for a, b in parse_availability(availability))


def trained_employee_ids(db: sqlite3.Connection) -> set[str]:
    total = len(TRAININGS)
    rows = db.execute(
        "SELECT employee_id FROM training_checkins GROUP BY employee_id HAVING COUNT(DISTINCT training_id) >= ?",
        (total,),
    ).fetchall()
    return {row["employee_id"] for row in rows}


def schedule_rotation(db: sqlite3.Connection) -> int:
    row = db.execute("SELECT value FROM settings WHERE key='schedule_rotation'").fetchone()
    return int(row["value"]) if row else 0


def advance_schedule_rotation(db: sqlite3.Connection) -> int:
    rotation = schedule_rotation(db) + 1
    db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('schedule_rotation',?)", (str(rotation),))
    return rotation


def generate_schedule(db: sqlite3.Connection, work_date: str):
    db.execute("DELETE FROM schedule WHERE work_date = ?", (work_date,))
    employees = [dict(row) for row in db.execute("SELECT * FROM employees ORDER BY id")]
    trained_ids = trained_employee_ids(db)
    rotation = advance_schedule_rotation(db)
    assigned_today = {employee["id"]: 0 for employee in employees}
    assigned_intervals = {employee["id"]: [] for employee in employees}
    for code, name, start, end, role, need in SHIFT_TEMPLATES:
        start_minutes, end_minutes = to_minutes(start), to_minutes(end)
        eligible = [
            employee for employee in employees
            if employee["id"] in trained_ids and employee["role"] == role and is_available(employee["availability"], start, end)
        ]
        if not eligible:
            continue
        eligible_by_id = sorted(eligible, key=lambda employee: employee["id"])
        rank = {employee["id"]: index for index, employee in enumerate(eligible_by_id)}
        eligible.sort(key=lambda employee: (assigned_today[employee["id"]], (rank[employee["id"]] - rotation) % len(eligible_by_id), employee["id"]))
        available = [
            employee for employee in eligible
            if all(existing_end <= start_minutes or end_minutes <= existing_start for existing_start, existing_end in assigned_intervals[employee["id"]])
        ]
        chosen = available[:need]
        for employee in chosen:
            db.execute(
                "INSERT INTO schedule(work_date, shift_code, shift_name, start_time, end_time, employee_id, role) VALUES (?,?,?,?,?,?,?)",
                (work_date, code, name, start, end, employee["id"], employee["role"]),
            )
            assigned_today[employee["id"]] += 1
            assigned_intervals[employee["id"]].append((start_minutes, end_minutes))
    return rotation


def employee_payload(db):
    trained_ids = trained_employee_ids(db)
    completed_counts = {
        row["employee_id"]: row["completed_count"]
        for row in db.execute("SELECT employee_id, COUNT(DISTINCT training_id) AS completed_count FROM training_checkins GROUP BY employee_id")
    }
    rows = []
    for row in db.execute("SELECT * FROM employees ORDER BY id"):
        item = dict(row)
        item["availability_slots"] = [f"{start}—{end}" for start, end in (p.split("-") for p in item["availability"].split(","))]
        item["training_completed_count"] = completed_counts.get(item["id"], 0)
        item["training_complete"] = item["id"] in trained_ids
        item["can_work"] = item["training_complete"]
        rows.append(item)
    return rows


def schedule_payload(db, work_date: str):
    rows = db.execute(
        "SELECT s.*, e.name, e.nickname, e.initials, e.availability, e.accommodation FROM schedule s JOIN employees e ON e.id=s.employee_id WHERE s.work_date=? ORDER BY s.start_time, s.employee_id",
        (work_date,),
    ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["within_availability"] = is_available(row["availability"], row["start_time"], row["end_time"])
        result.append(item)
    return result


def sessions_payload(db, work_date: str, employee_id: str | None = None):
    query = "SELECT w.*, e.name, e.nickname, e.hourly_rate FROM work_sessions w JOIN employees e ON e.id=w.employee_id WHERE w.work_date=?"
    args = [work_date]
    if employee_id:
        query += " AND w.employee_id=?"
        args.append(employee_id)
    query += " ORDER BY w.started_at DESC"
    result = []
    for row in db.execute(query, args).fetchall():
        item = dict(row)
        if item.get("seconds", 0) == 0 and item.get("ended_at"):
            started = datetime.fromisoformat(item["started_at"])
            ended = datetime.fromisoformat(item["ended_at"])
            item["seconds"] = max(0, round((ended - started).total_seconds()))
        result.append(item)
    return result


def parse_json():
    return request.get_json(silent=True) or {}


def requested_employee_ids(payload: dict) -> list[str]:
    ids = payload.get("employee_ids")
    if not ids and payload.get("employee_id"):
        ids = [payload["employee_id"]]
    return list(dict.fromkeys(ids or []))


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/api/bootstrap")
def bootstrap():
    work_date = request.args.get("date", date.today().isoformat())
    selected = request.args.get("employee")
    training_selected = request.args.get("training_employee")
    with connect() as db:
        settings = {row["key"]: row["value"] for row in db.execute("SELECT key,value FROM settings")}
        selected = selected or settings.get("selected_employee", "E001")
        training_selected = training_selected or settings.get("training_employee", selected)
        if db.execute("SELECT COUNT(*) FROM schedule WHERE work_date = ?", (work_date,)).fetchone()[0] != sum(shift[-1] for shift in SHIFT_TEMPLATES):
            generate_schedule(db, work_date)
        settings["schedule_rotation"] = str(schedule_rotation(db))
        employees = employee_payload(db)
        schedule = schedule_payload(db, work_date)
        trainings = [dict(row) for row in db.execute("SELECT * FROM trainings ORDER BY id")]
        completed = {
            row["training_id"] for row in db.execute("SELECT training_id FROM training_checkins WHERE employee_id=?", (training_selected,))
        }
        for training in trainings:
            training["completed"] = training["id"] in completed
        sessions = sessions_payload(db, work_date)
        trained_count = sum(employee["training_complete"] for employee in employees)
        summary = {
            "employees": len(employees),
            "filled_slots": len(schedule),
            "slot_count": sum(shift[-1] for shift in SHIFT_TEMPLATES),
            "available_check": all(item["within_availability"] for item in schedule),
            "training_progress": round(trained_count / len(employees) * 100),
            "trained_employees": trained_count,
            "untrained_employees": len(employees) - trained_count,
            "today_minutes": sum(item["minutes"] for item in sessions),
            "today_pay": sum(item["seconds"] / 3600 * item["hourly_rate"] for item in sessions),
            "schedule_rotation": schedule_rotation(db),
        }
        return jsonify({"date": work_date, "employees": employees, "schedule": schedule, "trainings": trainings, "sessions": sessions, "settings": settings, "selected_employee": selected, "training_employee": training_selected, "summary": summary, "shift_templates": [dict(zip(("code", "name", "start", "end", "role", "need"), row)) for row in SHIFT_TEMPLATES]})


@app.post("/api/schedule/generate")
def api_generate_schedule():
    work_date = parse_json().get("date", date.today().isoformat())
    with connect() as db:
        rotation = generate_schedule(db, work_date)
        return jsonify({"ok": True, "rotation_round": rotation, "schedule": schedule_payload(db, work_date)})


@app.post("/api/employee/availability")
def api_update_availability():
    payload = parse_json()
    employee_id = payload.get("employee_id")
    work_date = payload.get("date", date.today().isoformat())
    if not employee_id:
        return jsonify({"ok": False, "error": "缺少员工"}), 400
    try:
        availability = normalize_availability_slots(payload.get("slots"))
    except ValueError as error:
        return jsonify({"ok": False, "error": str(error)}), 400
    with connect() as db:
        employee = db.execute("SELECT id, name FROM employees WHERE id=?", (employee_id,)).fetchone()
        if not employee:
            return jsonify({"ok": False, "error": "员工不存在"}), 404
        if employee_id not in trained_employee_ids(db):
            return jsonify({"ok": False, "error": "只有完成四门培训的员工可以调整工作时段"}), 403
        db.execute("UPDATE employees SET availability=? WHERE id=?", (availability, employee_id))
        rotation = generate_schedule(db, work_date)
        schedule = schedule_payload(db, work_date)
        return jsonify({
            "ok": True,
            "employee_id": employee_id,
            "availability": availability,
            "rotation_round": rotation,
            "filled_slots": len(schedule),
            "slot_count": sum(shift[-1] for shift in SHIFT_TEMPLATES),
            "schedule": schedule,
        })


@app.post("/api/training/checkin")
def api_training_checkin():
    payload = parse_json()
    employee_id, training_id = payload.get("employee_id"), payload.get("training_id")
    if not employee_id or not training_id:
        return jsonify({"ok": False, "error": "缺少员工或课程"}), 400
    with connect() as db:
        if not db.execute("SELECT 1 FROM employees WHERE id=?", (employee_id,)).fetchone():
            return jsonify({"ok": False, "error": "员工不存在"}), 404
        if not db.execute("SELECT 1 FROM trainings WHERE id=?", (training_id,)).fetchone():
            return jsonify({"ok": False, "error": "课程不存在"}), 404
        db.execute("INSERT OR REPLACE INTO training_checkins(employee_id,training_id,completed_at) VALUES (?,?,?)", (employee_id, training_id, datetime.now().isoformat(timespec="seconds")))
        return jsonify({"ok": True})


@app.post("/api/session/start")
def api_start_session():
    payload = parse_json()
    employee_ids = requested_employee_ids(payload)
    work_date = payload.get("date", date.today().isoformat())
    if not employee_ids:
        return jsonify({"ok": False, "error": "请先选择至少一位员工"}), 400
    with connect() as db:
        placeholders = ",".join("?" for _ in employee_ids)
        known_ids = {row["id"] for row in db.execute(f"SELECT id FROM employees WHERE id IN ({placeholders})", employee_ids)}
        unknown_ids = [employee_id for employee_id in employee_ids if employee_id not in known_ids]
        if unknown_ids:
            return jsonify({"ok": False, "error": "包含不存在的员工", "unknown_ids": unknown_ids}), 400
        trained_ids = trained_employee_ids(db)
        blocked = [employee_id for employee_id in employee_ids if employee_id not in trained_ids]
        if blocked:
            blocked_names = [row["name"] for row in db.execute(f"SELECT name FROM employees WHERE id IN ({','.join('?' for _ in blocked)})", blocked)]
            return jsonify({"ok": False, "error": f"以下员工尚未完成四门培训，不能上岗：{'、'.join(blocked_names)}", "blocked_ids": blocked}), 403
        active = db.execute(f"SELECT employee_id FROM work_sessions WHERE employee_id IN ({placeholders}) AND status='active'", employee_ids).fetchall()
        if active:
            return jsonify({"ok": False, "error": "所选员工中有正在进行中的计时，请刷新后再操作"}), 409
        now = datetime.now().isoformat(timespec="seconds")
        for employee_id in employee_ids:
            db.execute("INSERT INTO work_sessions(employee_id,work_date,started_at,seconds,status) VALUES (?,?,?,0,'active')", (employee_id, work_date, now))
        return jsonify({"ok": True, "employee_ids": employee_ids, "started_at": now})


@app.post("/api/session/stop")
def api_stop_session():
    payload = parse_json()
    employee_ids = requested_employee_ids(payload)
    if not employee_ids:
        return jsonify({"ok": False, "error": "请先选择至少一位员工"}), 400
    with connect() as db:
        placeholders = ",".join("?" for _ in employee_ids)
        rows = db.execute(f"SELECT * FROM work_sessions WHERE employee_id IN ({placeholders}) AND status='active' ORDER BY id", employee_ids).fetchall()
        if not rows:
            return jsonify({"ok": False, "error": "所选员工没有进行中的计时"}), 400
        now = datetime.now()
        stopped = []
        for row in rows:
            started = datetime.fromisoformat(row["started_at"])
            seconds = max(1, round((now - started).total_seconds()))
            minutes = max(1, round(seconds / 60))
            db.execute("UPDATE work_sessions SET ended_at=?, seconds=?, minutes=?, status='completed' WHERE id=?", (now.isoformat(timespec="seconds"), seconds, minutes, row["id"]))
            stopped.append({"employee_id": row["employee_id"], "seconds": seconds, "minutes": minutes})
        return jsonify({"ok": True, "stopped": stopped, "seconds": sum(item["seconds"] for item in stopped), "minutes": sum(item["minutes"] for item in stopped)})


@app.post("/api/settings")
def api_settings():
    payload = parse_json()
    with connect() as db:
        for key in ("theme", "large_text", "selected_employee", "training_employee"):
            if key in payload:
                db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)", (key, str(payload[key])))
        return jsonify({"ok": True})


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "service": "远程上岗排班后端", "database": str(DB_PATH.name)})


if __name__ == "__main__":
    init_db()
    app.run(host="0.0.0.0", port=5173, debug=False)
else:
    init_db()
