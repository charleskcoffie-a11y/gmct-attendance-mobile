"""Upload store/screenshots/*.png to the App Store 1.0 draft (iPhone 6.9").

Only touches the iPhone screenshot set of the editable version's localizations.
Never submits anything. Run from .github/workflows/app-store-screenshots.yml.
"""
import glob, hashlib, json, os, sys, time, urllib.request, urllib.error
import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com/v1"
BUNDLE_ID = "org.gmctca.connect"
DISPLAY_TYPE = "APP_IPHONE_67"  # 6.7"/6.9" iPhone set (1320x2868 accepted)

def token():
    key = open(os.environ["ASC_KEY_PATH"]).read()
    now = int(time.time())
    return jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1000, "aud": "appstoreconnect-v1"},
                      key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"})

TOKEN = token()

def call(method, url, body=None, raw=None, headers=None):
    if not url.startswith("http"):
        url = API + url
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    h = headers or {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req) as r:
            txt = r.read()
            return json.loads(txt) if txt else {}
    except urllib.error.HTTPError as e:
        print(f"{method} {url} -> {e.code}: {e.read().decode()[:800]}")
        raise

app = call("GET", f"/apps?filter[bundleId]={BUNDLE_ID}")["data"][0]
versions = call("GET", f"/apps/{app['id']}/appStoreVersions?filter[platform]=IOS&limit=10")["data"]
editable = [v for v in versions if v["attributes"]["appStoreState"] in ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED")]
if not editable:
    sys.exit("No editable App Store version found: " + ", ".join(v["attributes"]["appStoreState"] for v in versions))
version = editable[0]
print("Version", version["attributes"]["versionString"], version["attributes"]["appStoreState"])

files = sorted(glob.glob("store/screenshots/*.png"))
for loc in call("GET", f"/appStoreVersions/{version['id']}/appStoreVersionLocalizations")["data"]:
    print("Localization", loc["attributes"]["locale"])
    sets = call("GET", f"/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets")["data"]
    sset = next((s for s in sets if s["attributes"]["screenshotDisplayType"] == DISPLAY_TYPE), None)
    if sset is None:
        sset = call("POST", "/appScreenshotSets", {"data": {"type": "appScreenshotSets",
            "attributes": {"screenshotDisplayType": DISPLAY_TYPE},
            "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": loc["id"]}}}}})["data"]
    # Replace whatever is in this one set so the order matches the files.
    for old in call("GET", f"/appScreenshotSets/{sset['id']}/appScreenshots")["data"]:
        call("DELETE", f"/appScreenshots/{old['id']}")
    new_ids = []
    for f in files:
        blob = open(f, "rb").read()
        shot = call("POST", "/appScreenshots", {"data": {"type": "appScreenshots",
            "attributes": {"fileName": os.path.basename(f), "fileSize": len(blob)},
            "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": sset["id"]}}}}})["data"]
        for op in shot["attributes"]["uploadOperations"]:
            part = blob[op["offset"]:op["offset"] + op["length"]]
            hdrs = {h["name"]: h["value"] for h in op["requestHeaders"]}
            call(op["method"], op["url"], raw=part, headers=hdrs)
        call("PATCH", f"/appScreenshots/{shot['id']}", {"data": {"type": "appScreenshots", "id": shot["id"],
            "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(blob).hexdigest()}}})
        print("  uploaded", os.path.basename(f))
        new_ids.append(shot["id"])
    # Make the display order match the file names (1, 2, 3, ...).
    call("PATCH", f"/appScreenshotSets/{sset['id']}/relationships/appScreenshots",
         {"data": [{"type": "appScreenshots", "id": i} for i in new_ids]})

# Wait for Apple to process and report states.
time.sleep(20)
for loc in call("GET", f"/appStoreVersions/{version['id']}/appStoreVersionLocalizations")["data"]:
    for s in call("GET", f"/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets")["data"]:
        if s["attributes"]["screenshotDisplayType"] != DISPLAY_TYPE:
            continue
        for shot in call("GET", f"/appScreenshotSets/{s['id']}/appScreenshots")["data"]:
            st = shot["attributes"].get("assetDeliveryState") or {}
            print(f"::notice::{loc['attributes']['locale']} {shot['attributes']['fileName']}: {st.get('state')} {st.get('errors') or ''}")
