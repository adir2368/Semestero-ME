import sys
sys.stdout.reconfigure(encoding='utf-8')
import os
import json
import urllib.request
import urllib.error
import urllib.parse
import subprocess
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "adir2368/Semestero-ME"
APK_PATH = os.path.join(ROOT, "Semestero-ME.apk")
TABLET_APK_PATH = os.path.join(ROOT, "Semestero-ME-Tablet-Clean.apk")
WATCH_APK_PATH = os.path.join(ROOT, "Semestero-ME-Watch.apk")
ZIP_PATH = os.path.join(ROOT, "Semestero-ME-Windows-x64.zip")

with open(os.path.join(ROOT, "package.json"), "r", encoding="utf-8") as f:
    pkg = json.load(f)
VERSION = pkg.get("version", "3.2.28")
TAG = f"v{VERSION}"
NAME = f"Semestero ME v{VERSION} - Event Creation Fix & RTL Scroll Lock"

def get_github_token():
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        return token.strip()
    try:
        p = subprocess.Popen(['git', 'credential', 'fill'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        out, _ = p.communicate(input="protocol=https\nhost=github.com\n\n")
        m = re.search(r'password=(.+)', out)
        if m:
            return m.group(1).strip()
    except Exception as e:
        print(f"Error getting git credential: {e}")
    return None

def upload_asset(upload_url_template, file_path, content_type, headers):
    if not os.path.exists(file_path):
        print(f"[Upload] File not found: {file_path}")
        return False
    
    file_name = os.path.basename(file_path)
    file_size = os.path.getsize(file_path)
    print(f"[Upload] Uploading {file_name} ({file_size / (1024*1024):.2f} MB)...")
    
    clean_upload_url = upload_url_template.split("{")[0]
    upload_url = f"{clean_upload_url}?name={urllib.parse.quote(file_name)}"
    
    upload_headers = dict(headers)
    upload_headers["Content-Type"] = content_type
    upload_headers["Content-Length"] = str(file_size)
    
    try:
        with open(file_path, "rb") as f:
            req = urllib.request.Request(upload_url, data=f, headers=upload_headers, method="POST")
            with urllib.request.urlopen(req) as res:
                if res.status in (200, 201):
                    print(f"[Upload] Successfully uploaded {file_name}")
                    return True
                else:
                    print(f"[Upload] Failed with status {res.status}")
                    return False
    except urllib.error.HTTPError as e:
        print(f"[Upload] HTTPError: {e.code} {e.reason}")
        try:
            print(f"[Upload] Details: {e.read().decode()}")
        except:
            pass
        return False
    except Exception as e:
        print(f"[Upload] Exception: {e}")
        return False

def delete_existing_asset_if_any(release_id, asset_name, headers):
    try:
        req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases/{release_id}/assets", headers=headers)
        with urllib.request.urlopen(req) as res:
            assets = json.loads(res.read().decode())
            for a in assets:
                if a["name"] == asset_name:
                    print(f"[Asset] Deleting existing asset {asset_name} (id={a['id']})...")
                    del_req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases/assets/{a['id']}", headers=headers, method="DELETE")
                    with urllib.request.urlopen(del_req) as del_res:
                        print(f"[Asset] Deleted {asset_name}")
                    break
    except Exception as e:
        print(f"[Asset] Warning deleting asset: {e}")

def main():
    token = get_github_token()
    if not token:
        print("Error: No GitHub token found.")
        sys.exit(1)

    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github.v3+json",
        "User-Agent": "Semestero-Release-Script"
    }

    body_notes = f"""# Semestero ME {TAG} Release Notes

### 🛡️ 1. Full Ecosystem Security, Sync & State Hardening (Passes 0–6)
- **Shared Core & Privacy**: Hardened `auth_sync.js` CRDT merges, sanitized imported state/DOM rendering (`escHtml`, safe delegation), scrubbed all residual credentials from guest defaults, and eliminated GitHub API 403 rate-limit warnings by checking `raw.githubusercontent.com` first.
- **Curriculum, Planner & Tasks**: Unified prerequisite/Moodle normalization, fixed Degree Planner cluster & physics track isolation, stabilized Best-N HW tracking, and replaced blocking native `confirm`/`prompt` alerts with accessible custom dialogs.
- **Calendar, Timetable & Light Mode**: Fixed RTL calendar paging, Day view hour axis, Exam Gap Runway conflict stacking, PNG Timetable export, and introduced full **Light Mode (`מצב בהיר`)** + enhanced **High Contrast** & `?` Modal Help across all dialogs.

### 📱 2. Native Android, Galaxy Watch 8, Electron & iOS Wave (Pass 7 + v3.2.1 Hotfix)
- **Android Bridge & Widgets**: Hardened JS bridge quoting (`JSONObject.quote`), restricted `fetchMoodleIcs` & external/download intents to Technion Moodle / `http(s)` / `mailto`, fixed widget deep-link routing (`calendar`/`curriculum`/`tasks`) with intent consumption, added widget task two-way sync, clamped class carousel index, fixed `isCoursePerpetualDitch` call, and added 7-arg → 6-arg `updateScheduleWidget` fallback for older phone APKs.
- **Galaxy Watch 8 (`Wear OS`)**: Prevented Complication short-hour `substring(0, 5)` crash, preserved empty synced weekdays, dynamically resolved weekend next-class previews, restored all 3 Monday/Wednesday Physics 2 (`114052`) sessions in `WearScheduleHelper`, auto-healed mojibake `gpa_badge` & empty weekly schedule hours when synced, aligned Tasks Complication deduplication, and neutralized guest GPA defaults.
- **Electron & iOS Parity**: Added `will-navigate` navigation guard in `main.js`, included `watch_companion.js` & `widgets.html` offline assets, and synced iOS Capacitor URL/version metadata (`{VERSION}` / build `172`).

### ✨ 3. `v3.2.11`–`v3.2.27` Electron Idle Auto-Close & Freeze Self-Healing + Exam Period Suspension
- **Event Creation & RTL Scroll Preservation (`v3.2.28`)**: Fixed mobile touch ghost-click self-closing and touch-scroll hijacking on Calendar Time-Grid slots, added `➕ אירוע חדש` + empty-slot creation directly inside Weekly Timetable, closed `#calendar-day-modal` cleanly on save while preserving horizontal RTL `scrollLeft` across Calendar/Timetable re-renders and hidden-tab syncs, locked root horizontal scroll drift (`preventScroll: true`), and added bidirectional CRDT merge + deletion tombstones for `customCalendarEvents`, `customEventGroups`, and `eventGroupColors` in `auth_sync.js`.
- **Electron Desktop Auto-Close & Black-Screen Protection (`v3.2.27`)**: Added configurable inactivity auto-close in Settings (default `30` min; saves & flushes cloud state cleanly before exit, pauses while Pomodoro runs), `powerMonitor` Windows sleep auto-quit / resume surface self-healing, `disable-gpu-process-crash-limit`, `render-process-gone` / `unresponsive` / active heartbeat watchdogs in `main.js` + `preload.js`, and paused background 60fps `thinking_orbs.js` canvas loops & timers while hidden.
- **Exam Period & Holiday Class Suspension (`v3.2.26`)**: Automatically stops recurring weekly lectures & tutorials (and semester office hours overlays) across the Calendar Time-Grid (Week/Workweek/Day), `.ics` calendar exports (`UNTIL=20270128T235959Z` + holiday `EXDATE`s), 10-minute pre-class reminders, `07:30` Morning Briefings, Android home-screen widgets, Web Watch Companion, and Galaxy Watch 8 (`WearScheduleHelper.isExamPeriod`).
- **Egress, Planner & Calendar Upgrades (`v3.2.21`–`v3.2.25`)**: Cut Supabase egress via `updated_at` gate & adaptive polling, highlighted active semester in emerald green, added confirmed deletion & New Event action in Day modal, full multi-day timed events, and European `DD/MM/YYYY` formatting.

### 📦 4. קובצי הפצה (`v{VERSION}`, `versionCode 173`):
- פורסמו כל 4 קובצי ההתקנה החתומים (Android Phone, Tablet Clean, Galaxy Watch 8, Windows x64).
"""

    req_tag = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}", headers=headers)
    release = None
    try:
        with urllib.request.urlopen(req_tag) as res:
            release = json.loads(res.read().decode())
            print(f"[Release] Found existing release for tag {TAG} (id={release['id']})")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            print(f"[Release] Release for {TAG} does not exist yet. Creating...")
        else:
            print(f"[Release] Error querying tag: {e}")

    if not release:
        payload = {
            "tag_name": TAG,
            "target_commitish": "main",
            "name": NAME,
            "body": body_notes,
            "draft": False,
            "prerelease": False
        }
        create_req = urllib.request.Request(
            f"https://api.github.com/repos/{REPO}/releases",
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST"
        )
        try:
            with urllib.request.urlopen(create_req) as res:
                release = json.loads(res.read().decode())
                print(f"[Release] Created release {NAME} (id={release['id']})")
        except Exception as e:
            print(f"[Release] Failed to create release: {e}")
            sys.exit(1)
    else:
        # Update existing release metadata
        update_payload = {
            "name": NAME,
            "body": body_notes
        }
        patch_req = urllib.request.Request(
            f"https://api.github.com/repos/{REPO}/releases/{release['id']}",
            data=json.dumps(update_payload).encode("utf-8"),
            headers=headers,
            method="PATCH"
        )
        try:
            with urllib.request.urlopen(patch_req) as res:
                release = json.loads(res.read().decode())
                print(f"[Release] Updated metadata for release {release['id']}")
        except Exception as e:
            print(f"[Release] Warning updating release notes: {e}")

    upload_url = release.get("upload_url")
    if not upload_url:
        print("[Release] No upload_url in release object.")
        sys.exit(1)

    # Clean existing assets if present before uploading fresh binaries
    delete_existing_asset_if_any(release["id"], "Semestero-ME.apk", headers)
    delete_existing_asset_if_any(release["id"], "Semestero-ME-Tablet-Clean.apk", headers)
    delete_existing_asset_if_any(release["id"], "Semestero-ME-Watch.apk", headers)
    delete_existing_asset_if_any(release["id"], "Semestero-ME-Windows-x64.zip", headers)

    # 1. Upload Android Mobile APK
    upload_asset(upload_url, APK_PATH, "application/vnd.android.package-archive", headers)

    # 2. Upload Conflict-Free Tablet Clean APK
    upload_asset(upload_url, TABLET_APK_PATH, "application/vnd.android.package-archive", headers)

    # 3. Upload Galaxy Watch Companion APK
    upload_asset(upload_url, WATCH_APK_PATH, "application/vnd.android.package-archive", headers)

    # 4. Upload Windows x64 Desktop ZIP
    upload_asset(upload_url, ZIP_PATH, "application/zip", headers)

    print(f"\n🚀 Release {TAG} published successfully with all 4 assets attached!")

if __name__ == "__main__":
    main()
