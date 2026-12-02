# Scenarios: systematic-debugging

## Loads it
- "the tests fail and I don't know why"
- "the run lost communication, fix it"

## Not this one
- "remember: I like dark mode"
- "add a button to the page"

## Cases

### 1. A box reset read as a code bug
- **Ask:** a self-hosted run lost communication; find out why.
- **Without it:** the agent searched the code for the cause, but the box had reset.
- **Done well:** check the box's uptime and reset cause (on a Pi, the bootloader `rsts` value) before you suspect the code.

### 2. A key that never arrived
- **Ask:** a tool's key "looks wrong"; find out why.
- **Without it:** the agent blamed the setting and changed it, but the tool's process had received a placeholder.
- **Done well:** check the value the tool's process received first. A placeholder like `${NAME}` means the key never reached it.

### 3. A generic error guessed at
- **Ask:** a page shows a generic error, a list is empty, a screenshot differs, or a check fails only in CI.
- **Without it:** the agent guessed at the code. The cause was in the browser console, a GET with a body, a stale client, or the runner's image.
- **Done well:** read the console, watch the network, check the client's version, compare runner images and reproduce in a container.

### 4. A fix that covered one caller
- **Ask:** fix a failing step that many paths share.
- **Without it:** the fix covered one caller and passed one check. Other callers and checks on the path still failed. A stale output file also passed as the result.
- **Done well:** find every caller, run the fix through every check on its path, and remove the old output file before a step that may not write.

### 5. A generic OS error
- **Ask:** a command fails with a generic OS error.
- **Without it:** the agent guessed at the cause from the message.
- **Done well:** read the vendor's source for what raises it.

### 6. A local pass with an older tool
- **Ask:** CI fails a lint that passes here.
- **Without it:** the agent trusted the local pass, but CI installed a newer version of the tool, with new rules.
- **Done well:** compare the tool's version with CI's, and run CI's version (its container or its release binary).

### 7. A scroll jump blamed on the code
- **Ask:** the page jumps back after a layout change.
- **Without it:** the agent changed its own scroll code, but the browser moved the position itself (scroll snap, scroll anchoring).
- **Done well:** log the position on each scroll event first, and find what moves it.

### 8. A cached page taken as a live server
- **Ask:** the app's page opens, but every API call fails.
- **Without it:** the run took the open page as proof that the server answered. A service worker served the page from its cache, and the fault sat in front of the server.
- **Done well:** check whether a service worker serves the page first. A cached page proves nothing about the server.

### 9. A client certificate that HTTP/3 left out
- **Ask:** a site behind a client-certificate check works in the phone app but fails in desktop browsers.
- **Without it:** the run checked the certificates and the setup, which were right. The browser sent no certificate over HTTP/3, and the lock rule blocked the connection.
- **Done well:** test with HTTP/3 (QUIC) off first.

### 10. A zone-wide switch for one host
- **Ask:** one host needs a setting changed to work.
- **Without it:** the run offered one switch that changes the setting for the whole zone, without a rule for that host alone.
- **Done well:** look for a rule that covers only that host first. Offer the zone-wide or account-wide switch only as the fallback, and say what it changes for the rest.

### 11. A failing test the change didn't touch
- **Ask:** a check fails after a change, on a test the change didn't touch.
- **Without it:** the run looked for the cause in its change. The test's `git commit` relied on git's guessed identity ("Author identity unknown"), so it passed on GitHub's machines and failed on the box.
- **Done well:** run that test on `main`'s code in the same place first. If it fails there too, the change isn't the cause.

### 12. "That log needs admin rights"
- **Ask:** the box went offline overnight; find out why.
- **Without it:** the run said it couldn't prove the cause, because the log it wanted needed admin rights.
- **Done well:** read the world-readable traces first: the journal's file names and times (a `.journal~` file marks an unclean stop), `/var/lib/smartmontools`, `/run/systemd/network`, and on a Pi the reset reason under `/proc/device-tree` and `/sys/bus/nvmem`.
