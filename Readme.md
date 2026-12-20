# [⬇ Download the full report (dwibana.pdf)](https://github.com/vladimirborgoyary/dwibana/raw/main/dwibana.pdf)

## Hit bandwidth limits in about 3 hours

Running this script for just about 3 hours hit the site's bandwidth limits — because there was no rate limiting, no WAF and no CDN in front of the server.

![dwi.js](dwi_js.png)

![Bandwidth limit exceeded](bandwidth_limit_exceeded.png)

### How to run

1. **Download Node.js** — install it from [nodejs.org](https://nodejs.org/).
2. **Clone this repo or just download the "dwi.js" script:**
3. **Run the script:**

   ```
   node dwi.js
   ```

---

# Dwijing Festival 2026 website

**Website audit · Issues report**

Issues and problems found on dwijingfestival2026.com, with a suggested fix for each.

| | |
|---|---|
| Site | dwijingfestival2026.com |
| Report date | 18 Dec 2026 |
| Issues | 18 |
| Sections | 4 |

## Summary

**18 issues found:** 5 high, 7 medium and 6 low severity issues across the site, its server and its content. The high items break core functionality or expose the server today. Every suggested fix is a recommendation.

| Severity | Issues |
|---|---:|
| High | 5 |
| Medium | 7 |
| Low | 6 |
| **Total** | **18** |

## Issue by issue

### 01 High severity (4 issues)

| # | Issue | Severity |
|---|---|---|
| 1 | No HTTPS enforcement + site-wide mixed content | High |
| 2 | Contact form is just a dummy and does not work | High |
| 3 | Homepage ships without its stylesheet | High |
| 4 | Core JS is never loaded | High |

### 02 Medium severity (5 issues)

| # | Issue | Severity |
|---|---|---|
| 5 | Directory listing enabled | Medium |
| 6 | Outdated, vulnerable JS libraries | Medium |
| 7 | Zero security headers | Medium |
| 8 | Broken custom error document | Medium |
| 9 | No robots.txt, no sitemap.xml, no /.well-known/security.txt | Medium |

### 03 Network exposure and hosting (3 issues)

| # | Issue | Severity |
|---|---|---|
| N1 | Too many exposed ports (open ports risk) | High |
| N2 | No WAF and exposed public IP address of the primary server | Medium |
| N3 | Cheap web hosting | Medium |

### 04 Low severity and hygiene (6 issues)

| # | Issue | Severity |
|---|---|---|
| L1 | Duplicate DOM IDs on the homepage | Low |
| L2 | Mixed URL style | Low |
| L3 | No canonical tags | Low |
| L4 | No privacy page or cookie notice | Low |
| L5 | Copy errors that read as sloppiness | Low |
| L6 | Unoptimised images | Low |

## Issue details

### 01 High severity

#### 1. No HTTPS enforcement + site-wide mixed content

**Severity:** High

**What's wrong**

`http://` serves 200 with no redirect to `https://`, and every internal link/asset in the HTML is hardcoded absolute `http://`. So even on an HTTPS page the jQuery `<script>` is plain HTTP, which is active mixed content, and browsers block it. No HSTS observed.

The asset host is also baked into every URL, so migrating to protocol-relative or relative paths needs a global find-replace across all pages.

**Impact**

The whole JS layer dies on HTTPS, and users clicking nav links get bounced back to HTTP.

**Suggested fix** *(recommendation)*

Add a site-wide 301 redirect from HTTP to HTTPS, send a Strict-Transport-Security (HSTS) header, and replace the hardcoded absolute http:// URLs with relative paths across all pages.

---

#### 2. Contact form is just a dummy and does not work

**Severity:** High

**What's wrong**

The contact form is just a dummy and does not work. The form POSTs to a static .html file with no handler and no JS listener, so submissions are silently discarded.

```html
<form id="contact-form" method="post" action="http://dwijingfestival2026.com/contact.html#">
```

The email address on the same page is also misspelled: `info@dwijingfestval.com` (missing "i"). Worth checking whether that mailbox even exists.

**Impact**

Anyone using that form for stall applications or camping bookings loses their message.

**Suggested fix** *(recommendation)*

Wire the form to a real handler (server-side script or a form service) with a success/failure message, and correct the email address after confirming which mailbox is live.

---

#### 3. Homepage ships without its stylesheet

**Severity:** High

**What's wrong**

In `index.html` the "Main Stylesheet" block is an empty comment, with no `<link>` at all. `contact.html` correctly loads `css/style.css`.

**Impact**

The homepage renders unstyled.

**Suggested fix** *(recommendation)*

Add the missing `<link rel="stylesheet" href="css/style.css">` to index.html, matching contact.html.

---

#### 4. Core JS is never loaded

**Severity:** High

**What's wrong**

`js/main.js` returns 404 and no page references it. `bootstrap.min.js` exists at `/plugins/bootstrap/js/` but is never included. Only `jquery.js` loads.

**Impact**

Navbar dropdowns, the day-by-day tab panels, slick carousels, magnific popups, the SyoTimer countdown and the Google Map init are all inert.

**Suggested fix** *(recommendation)*

Restore js/main.js and add script tags for bootstrap.min.js and main.js (and the plugin scripts they depend on) on every page, after jQuery.

---

### 02 Medium severity

#### 5. Directory listing enabled

**Severity:** Medium

**What's wrong**

Apache autoindex is on for `/images/`, `/css/` and `/plugins/`, giving a full file inventory with modification timestamps.

**Impact**

Hands an attacker the complete asset map, confirms there's no build pipeline or hashed filenames, and exposes anything someone drops there later.

**Suggested fix** *(recommendation)*

Turn off autoindex (`Options -Indexes`) for the whole site.

---

#### 6. Outdated, vulnerable JS libraries

**Severity:** Medium

**What's wrong**

| Library | In use | Baseline | Known issues |
|---|---|---|---|
| jQuery | 3.3.1 | 3.7.1 | `CVE-2019-11358` prototype pollution via jQuery.extend; `CVE-2020-11022 / CVE-2020-11023` XSS in htmlPrefilter, reachable through .html()/.append() with untrusted input |
| Bootstrap | 4.3.1 | 5.x | `CVE-2019-8331` XSS via data-* attributes in tooltip/popover |

Both are served first-party with no SRI, no version query string, and jQuery is served unminified. Current baselines are jQuery 3.7.1 and Bootstrap 5.x.

**Impact**

Known XSS and prototype-pollution vulnerabilities in client-side code.

**Suggested fix** *(recommendation)*

Upgrade to jQuery 3.7.1 and Bootstrap 5.x (minified), and add SRI hashes or versioned filenames.

---

#### 7. Zero security headers

**Severity:** Medium

**What's wrong**

No CSP, no X-Frame-Options / frame-ancestors, no X-Content-Type-Options, no Referrer-Policy, no Permissions-Policy.

Verify the actual response headers with `curl -I`, since the scrape can't show them.

**Impact**

Nothing here is exploitable today, but the moment a booking or payment page lands, clickjacking and script injection have no second line of defence.

**Suggested fix** *(recommendation)*

Add Content-Security-Policy (with frame-ancestors), X-Content-Type-Options: nosniff, Referrer-Policy and Permissions-Policy headers.

---

#### 8. Broken custom error document

**Severity:** Medium

**What's wrong**

Every 404 returns Apache's default page plus a second "…error was encountered while trying to use an ErrorDocument to handle the request." The configured error page is missing.

**Impact**

Confirms server fingerprint and misconfiguration.

**Suggested fix** *(recommendation)*

Create the custom 404 page the ErrorDocument directive points to, or correct the directive's path.

---

#### 9. No robots.txt, no sitemap.xml, no /.well-known/security.txt

**Severity:** Medium

**What's wrong**

None of `robots.txt`, `sitemap.xml` or `/.well-known/security.txt` is present.

**Suggested fix** *(recommendation)*

Add robots.txt, sitemap.xml and /.well-known/security.txt.

---

### 03 Network exposure and hosting

#### N1. Too many exposed ports (open ports risk)

**Severity:** High

**What's wrong**

The following ports and services are flagged as a risk on the server:

| Port | Service | Why it's the risk |
|---|---|---|
| 2087 | WHM | Root-level control panel. Compromise = whole account and every neighbour's vhost on that box. |
| 2086 | WHM, plain HTTP | Same, credentials in clear text. |
| 2083 / 2082 | cPanel | Login form, TLS / no TLS. Unlimited password guessing unless cPHulk is tuned. |
| 2096 / 2095 | Webmail | Horde and Roundcube. Historically the softest target on any cPanel server — CVE pile-ups, and users reuse passwords there. |
| 10000 | Webmin | Pre-auth RCE in older builds; a public Webmin is an instant flag. |
| 3306 | MySQL | Publicly bound = brute force plus version CVEs. Should be localhost-only on shared hosting. |
| 21 | FTP | Plaintext credentials, often the same as cPanel. Anonymous-login misconfig is common. |
| 25 | SMTP/Exim | Open relay test; Exim has a long CVE history. |
| 22 | SSH | Only a finding if password auth is on and fail2ban is absent. |
| 8080 / 8443 / 3000 / 5000 / 9000 | Alt app servers | Forgotten staging apps, unpatched Tomcat/Jenkins, debug consoles. |

**Impact**

Control panel (WHM, cPanel, Webmin), webmail and database ports open to the internet give attackers direct login and exploit targets; compromise of WHM means the whole account and every neighbouring vhost on that box.

**Suggested fix** *(recommendation)*

Firewall the control panel, webmail, Webmin and database ports so only trusted IPs or a VPN can reach them; close the plain-text variants (2086, 2082, 2095, FTP on 21) in favour of TLS and SFTP; bind MySQL to localhost; tune cPHulk; keep Exim patched and confirm it is not an open relay; turn off SSH password auth and enable fail2ban; shut down or firewall any forgotten apps on 8080 / 8443 / 3000 / 5000 / 9000.

---

#### N2. No WAF and exposed public IP address of the primary server

**Severity:** Medium

**What's wrong**

The public IP address of the primary server, `146.88.26.214`, is exposed and publicly accessible without any web application firewall (WAF) in front of it.

**Impact**

All web traffic, including attacks, reaches the server directly, with no filtering, rate limiting or bot protection in front of the site and the exposed ports above.

**Suggested fix** *(recommendation)*

Put the site behind a WAF / CDN and restrict the origin server so it only accepts web traffic from that WAF.

---

#### N3. Cheap web hosting

**Severity:** Medium

**What's wrong**

The site runs on cheap shared web hosting: a cPanel / WHM server where other accounts' sites (vhosts) share the same box, with webmail, Webmin, MySQL and FTP exposed to the internet (see N1), and Apache left on default settings (default error pages and directory listing, see items 5 and 8).

**Impact**

The festival site's security depends on the host and on every other account on the same server. A compromised neighbour or control panel login can reach the festival site, and server-level hardening is outside the festival's control.

**Suggested fix** *(recommendation)*

Move to managed, VPS or cloud hosting where the festival site is isolated and server settings are under your control, with only web ports open to the public, a WAF in front, and admin, database and FTP access limited to trusted IPs.

---

### 04 Low severity and hygiene

#### L1. Duplicate DOM IDs on the homepage

**Severity:** Low

**What's wrong**

TopicTab, myTabContent, home-tab, profile-tab, contact-tab are each repeated four times (Days 1–12). Tab panes are wired by colliding selectors, so Day 4–12 tabs fight Day 1–3 once JS is fixed.

**Suggested fix** *(recommendation)*

Give each day group unique IDs and update the tab targets to match.

---

#### L2. Mixed URL style

**Severity:** Low

**What's wrong**

The hero background is inline `url(images/banner/banner-2.png)` (relative) while everything else is absolute.

**Suggested fix** *(recommendation)*

Standardise on relative paths (see item 1).

---

#### L3. No canonical tags

**Severity:** Low

**What's wrong**

No canonical tags, no www/apex canonicalisation.

**Suggested fix** *(recommendation)*

Add canonical tags and redirect one host (www or apex) to the other.

---

#### L4. No privacy page or cookie notice

**Severity:** Low

**What's wrong**

No privacy page or cookie notice despite Google Maps and WhatsApp embeds.

**Suggested fix** *(recommendation)*

Add a privacy page and a cookie notice covering the embeds.

---

#### L5. Copy errors that read as sloppiness

**Severity:** Low

**What's wrong**

"DWING FESTIVAL-2028", "BOLLYWOOD ARIST", "SINGHER", "FIANL ROUND", "CULCUTTA".

**Suggested fix** *(recommendation)*

Proofread and correct the copy across all pages.

---

#### L6. Unoptimised images

**Severity:** Low

**What's wrong**

Unoptimised images (40K logo PNG, 28K avatar JPG).

**Suggested fix** *(recommendation)*

Compress images and serve modern formats (e.g. WebP) where supported.

---

## Total issues found

**18** issues: 5 high · 7 medium · 6 low

### Fix first

- **1** No HTTPS enforcement + site-wide mixed content
- **2** Contact form is just a dummy and does not work
- **3** Homepage ships without its stylesheet
- **4** Core JS is never loaded
- **N1** Too many exposed ports (open ports risk)

*Severity ratings are as set out in each section. Every suggested fix in this report is a recommendation, not a finding.*
