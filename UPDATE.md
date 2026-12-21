# Deploying this update

Keep backend, frontend and Dockerfile together at the repository root. This is one Spring Boot application. Maven packages the browser files inside the JAR.

1. Back up your project and database. Copy the contents of the extracted SketchSync folder into the application repository. Keep your own Git history and environment settings. Review the diff before pushing.
2. Deploy the root Dockerfile on the app host. Run one instance because login sessions and cursor presence live in memory. Place it close to your MySQL server to reduce delays on writes. The database alone cannot serve the board.
3. Keep DB_URL (a JDBC MySQL URL), DB_USER and DB_PASSWORD in the app host's environment. Use the existing database and connection settings if working. For a public HTTPS deployment with a trusted forwarding proxy, set SECURE_COOKIE=true and FORWARD_HEADERS=framework. The Dockerfile binds to all interfaces and the app reads PORT. Do not expose database credentials to the browser.
4. Allow streaming responses on /api/boards/{id}/events. Disable buffering for that route if your proxy supports it. When events stop arriving, the browser requests /snapshot periodically. Cursors require streaming.
5. Reload the updated application once. Generate a new group invitation in Share. Choose Can edit for people who should draw. Anyone signed in with the link can join with that role for 30 days. Single-use links last 7 days or until used. Existing links keep their original expiry and usage rules. Cancel all outstanding links before removing a member who could rejoin through a group link. Cancellation alone does not remove existing members.

## Local build

From the extracted SketchSync folder, with Java 17 or 21 and Maven on PATH, run the following in PowerShell. Configure the separate whiteboard_test database as described in SETUP.md before running tests. Never use production credentials for tests.

    mvn -f backend/pom.xml clean verify
    java -jar backend/target/whiteboard.jar

For a build without database tests, use mvn -f backend/pom.xml -DskipTests package. The running application still requires MySQL.

## Smoke test

Open the same board with separate signed-in accounts. Switch from Pen to Shapes with the colour panel open. Select a rectangle and drag. Switch to Pen and pick a swatch. Draw several fast strokes while Saving is visible. Check the other browser without reloading, then reopen the board to confirm persistence. Test a third account on the same group invitation and check that a Viewer cannot write. Check chat and checkpoint restore.

Use one application instance so the SSE connections share the same in-memory room. With two signed-in browser profiles, hold the pen down and draw a large circle slowly. The second browser should show the line before release. Release the pen and wait for Saved, then reopen the board to check persistence.

While friends are present the pen, highlighter and shapes send lightweight previews approximately every 50 ms during movement. The preview layer is temporary and excluded from exports and history. It clears on cancellation, replacement by saved objects, or five seconds of silence. Completed strokes start saving on release. If streaming fails, the existing periodic snapshot fallback shows committed changes only. A delayed database or a large drawing can still increase latency. Concurrent full-board edits can produce a conflict. Export a PNG before reloading if the conflict banner appears.

## Performance checks

The board uses a separate preview canvas while drawing. The client requests delta=true on the event stream. A patch contains only the new revision, added objects and removed IDs. The server rechecks membership before delivery and sends a complete state after missed revisions, reconnects or role changes. A client requesting compact acknowledgements gets just the revision and compact flag on a new patch with a matching base. Retries and concurrent changes still return the authoritative board. History and sharing data load when opened.

To diagnose a deployed save, open browser developer tools, choose Network, draw a short stroke and select the POST to ops/patch. In response headers, Server-Timing reports save;dur in milliseconds for the transactional service including commit. Compare it to the total request time. A large server time suggests checking database distance, row contention and board size. A much larger total indicates delays outside the save transaction. Test a blank board as well as an existing one. Do not share cookies, request bodies or database credentials.
