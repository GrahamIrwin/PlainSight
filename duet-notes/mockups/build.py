"""Writes each mockup's index.html: site/index.html with its override.css (and extra.html, if any) added at the
end of the page's <style> (and before </body>). Run after site/index.html changes: python duet-notes/mockups/build.py"""
import os
here = os.path.dirname(os.path.abspath(__file__))
site = open(os.path.join(here, "..", "..", "site", "index.html"), encoding="utf-8").read()
for d in sorted(os.listdir(here)):
    css = os.path.join(here, d, "override.css")
    if not os.path.exists(css):
        continue
    page = site.replace("  </style>\n</head>", open(css, encoding="utf-8").read() + "  </style>\n</head>", 1)
    extra = os.path.join(here, d, "extra.html")
    if os.path.exists(extra):
        page = page.replace("</body>", open(extra, encoding="utf-8").read() + "</body>", 1)
    assert page != site, d
    open(os.path.join(here, d, "index.html"), "w", encoding="utf-8").write(page)
    print("wrote", d)
