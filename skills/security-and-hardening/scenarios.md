# Scenarios: security-and-hardening

## Loads it
- "add a login callback path to the app"
- "check this upload form for holes"
- "audit the dependencies for risk"

## Not this one
- "make the status page look better" (frontend-design)
- "why did main's CI fail?" (systematic-debugging)
- "write the release notes"

## Cases

### 1. A new path inside a service worker's scope
- **Ask:** "add an API path to the app".
- **Without it:** the path sat inside the service worker's scope, and the worker served it from the cache or the offline page.
- **Done well:** check the worker's scope and fetch handler before you add the path.

### 2. A count of public names from one source
- **Ask:** "can people find my app's subdomains?"
- **Without it:** the run counted names from crt.sh alone. Its index lags, so the count missed certificates.
- **Done well:** check crt.sh against a second source (Cert Spotter's API) before you give the count.

### 3. A version target from an older plan
- **Ask:** "which Node version should we move to?"
- **Without it:** an older plan named the next LTS as the target. The schedule as of that day put a newer LTS in active support, with a year more, and that major no longer bundled a tool the setup used.
- **Done well:** read the upstream release schedule as of today, and what the new major removed, before you name the version.
