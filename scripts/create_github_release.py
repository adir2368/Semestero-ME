import sys
sys.stdout.reconfigure(encoding='utf-8')
import os
import json
import urllib.request
import urllib.error
import urllib.parse
import subprocess
import re
import html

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
NAME = f"Semestero ME v{VERSION}"


def get_release_notes():
    """What changed in this version, taken from the app's own changelog (index.html), then app.js."""
    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        entry = re.search(r"<li><strong>v" + re.escape(VERSION) + r"\b.*?</li>", f.read(), re.S)
    if entry:
        return html.unescape(re.sub(r"<[^>]+>", "", entry.group(0))).strip()
    with open(os.path.join(ROOT, "app.js"), "r", encoding="utf-8") as f:
        desc = re.search(r'description:\s*"v' + re.escape(VERSION) + r':\s*([^"]*)"', f.read())
    return desc.group(1).strip() if desc else "עדכון גרסה"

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

    body_notes = f"""# Semestero ME {TAG}

{get_release_notes()}

### קובצי התקנה
- `Semestero-ME.apk`: טלפון אנדרואיד
- `Semestero-ME-Tablet-Clean.apk`: טאבלט
- `Semestero-ME-Watch.apk`: שעון Galaxy
- `Semestero-ME-Windows-x64.zip`: מחשב Windows
"""

    # The list also has drafts, for example one that an earlier run could not finish
    req_list = urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases?per_page=30", headers=headers)
    try:
        with urllib.request.urlopen(req_list) as res:
            release = next((r for r in json.loads(res.read().decode()) if r["tag_name"] == TAG), None)
    except Exception as e:
        print(f"[Release] Failed to list releases: {e}")
        sys.exit(1)
    print(f"[Release] Found existing release for tag {TAG} (id={release['id']})" if release else f"[Release] Release for {TAG} does not exist yet. Creating...")

    if not release:
        payload = {
            "tag_name": TAG,
            "target_commitish": "main",
            "name": NAME,
            "body": body_notes,
            "draft": True, # students see it only when all its files are in: "latest" would otherwise lead to missing files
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

    # A file that is already there is deleted only right before its new copy goes up
    apk = "application/vnd.android.package-archive"
    for path, content_type in ((APK_PATH, apk), (TABLET_APK_PATH, apk), (WATCH_APK_PATH, apk), (ZIP_PATH, "application/zip")):
        if not os.path.exists(path):
            print(f"[Release] {path} is missing. {TAG} is not published.")
            sys.exit(1)
        delete_existing_asset_if_any(release["id"], os.path.basename(path), headers)
        if not upload_asset(upload_url, path, content_type, headers):
            print(f"[Release] {os.path.basename(path)} did not upload. Run the release again.")
            sys.exit(1)

    if release.get("draft"):
        publish_req = urllib.request.Request(
            f"https://api.github.com/repos/{REPO}/releases/{release['id']}",
            data=json.dumps({"draft": False, "make_latest": "true"}).encode("utf-8"),
            headers=headers,
            method="PATCH"
        )
        try:
            with urllib.request.urlopen(publish_req):
                pass
        except Exception as e:
            print(f"[Release] Failed to publish the draft: {e}")
            sys.exit(1)

    print(f"\n🚀 Release {TAG} published successfully with all 4 assets attached!")

if __name__ == "__main__":
    main()
