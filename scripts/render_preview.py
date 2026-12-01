"""Render sample cover letters (EN + FR) exactly as the pipeline will:
cover_letter.<lang>.md (text) + proof_bank.json (facts) + style_rules.json (fixed values) -> cover_letter.html -> PDF/PNG.
Only 'ai' values below would come from Gemini in production; here they are hand-written for a fictional job."""
import json, pathlib, sys, re, html
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(sys.argv[1]); OUT = pathlib.Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True)
T = ROOT / "templates"
tpl = (T / "cover_letter.html").read_text()
bank = {p["id"]: p for p in json.loads((T / "proof_bank.json").read_text())["proofs"]}
rules = json.loads((T / "style_rules.json").read_text())

contact = {"phone": "+216 93 390 222", "email": "selim8boudaga@gmail.com", "linkedin_url": "linkedin.com/in/your-handle"}
job = {"company": "Northwind Software", "job_title": "Junior Full-Stack Engineer", "source": "LinkedIn"}   # fictional

ai = {
    "en": {
        "fit_focus": "the development of TypeScript services in production",
        "greeting": "Dear Hiring Manager,", "proof_1_id": "winourent_saas", "proof_2_id": "eps_tracking_tool",
    },
    "fr": {
        "job_title": "Développeur Full-Stack Junior", "source": "Tanitjobs",
        "fit_focus": "le développement de services TypeScript en production",
        "greeting": "Madame, Monsieur,", "salutation": "Madame, Monsieur", "proof_1_id": "winourent_saas", "proof_2_id": "eps_tracking_tool",
    },
}

def fill(text, v):
    return re.sub(r"\{\{(\w+)\}\}", lambda m: v[m.group(1)], text)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    pg = b.new_page(viewport={"width": 794, "height": 1123}, device_scale_factor=2)
    for lang in ("en", "fr"):
        a = ai[lang]; cv = rules["code_values"]
        v = {**contact, **job, **{k: x for k, x in a.items() if isinstance(x, str)}}
        v["proof_1"] = bank[a["proof_1_id"]][lang]
        v["proof_2"] = bank[a["proof_2_id"]][lang]
        v["source_phrase"] = cv["source_phrase"][lang].format(source=v["source"])
        v["availability"] = cv["availability"][lang]
        v["opening_stack"] = cv["opening_stack"][lang]
        v.setdefault("salutation", "")
        md = fill((T / f"cover_letter.{lang}.md").read_text(), v).strip()
        first, body = md.split("\n", 1)
        subject = first.split(":", 1)[1].strip()
        paras = [q.strip() for q in body.strip().split("\n\n") if q.strip()]
        words = sum(len(q.split()) for q in paras)
        page_vars = {**v, "lang": lang, "headline": cv["headline"][lang],
                     "location": "Sousse, Tunisia" if lang == "en" else "Sousse, Tunisie",
                     "subject_line": subject}
        out = tpl.replace("{{{body_html}}}", "".join(f"<p>{html.escape(q)}</p>" for q in paras))
        out = re.sub(r"\{\{(\w+)\}\}", lambda m: html.escape(page_vars[m.group(1)]), out)
        out = out.replace("<head>", f'<head><base href="{T.resolve().as_uri()}/">', 1)
        f = OUT / f"sample_{lang}.html"; f.write_text(out)
        pg.goto(f.as_uri()); pg.wait_for_timeout(400)
        pg.pdf(path=str(OUT / f"cover_letter_sample_{lang}.pdf"), format="A4", print_background=True, prefer_css_page_size=True)
        pg.screenshot(path=str(OUT / f"cover_letter_sample_{lang}.png"))
        banned = [w for w in rules["banned_phrases"][lang] if w.lower() in body.lower()]
        print("ok", lang, words, "words", "banned:", banned)
    b.close()
