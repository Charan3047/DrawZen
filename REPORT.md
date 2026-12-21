# WhiteBoard · implementation report

## MVC request flow

The browser submits a Thymeleaf form or a same-origin fetch request. Spring Security resolves the session and validates CSRF on writes. MVC controllers in `in.whiteboard.controller` bind input and select a template or a JSON result. Services validate roles and perform transactional operations. The repository package contains Spring Data interfaces for accounts, boards and membership projections. Other queries and row locks use the JPA EntityManager in the service layer. Hibernate maps entities to the original seven MySQL tables.

Example: a brush gesture sends object additions to the patch endpoint. DrawingService locks the board, checks editor access and looks up the receipt. For a new request it merges the objects by ID, validates the complete drawing, advances the version and inserts a receipt. A committed snapshot can then be sent to other members by LiveRooms. The client reconciles the server response with the drawing. Full replace and checkpoint restore also check the caller's base revision. An editor can erase an object by ID without replacing another editor's unrelated stroke.

The layers are under `backend/src/main/java/in/whiteboard`. AccountService handles registration and user lookup. BoardService handles board lifecycle. MembershipService authorizes operations. SharingService coordinates invitations and roles. DrawingService applies writes and maintains checkpoints. RoomReader reads a transactionally consistent snapshot. LiveRooms manages SSE connections and transient cursors. The `frontend/src/main/resources/templates` directory holds the MVC views, and `static/js` contains the canvas, renderer and collaboration client.

## Entity relationships

| Table | Primary key | Relationships and purpose |
|---|---|---|
| accounts | id (UUID string) | Unique lowercase username, display name and BCrypt hash. |
| boards | id (UUID string) | Title, background, drawing LONGTEXT, revision and last update time. |
| members | board_id + account_id | Many-to-many association from accounts to boards. The access level is owner, editor or viewer. Creating a board also inserts its owner. |
| board_links | token_hash | Many links per board. Only a digest is persisted, with a role and millisecond expiry. |
| messages | board_id + revision | Each chat row references a board and author. The message is ordered within the same sequence as drawing changes. |
| checkpoints | id | Each checkpoint belongs to one board and stores the drawing JSON, item count and timestamp. |
| receipts | board_id + account_id + op_id | Marks a committed client request. Deleting a board cascades to its associated rows. |

## Pages and endpoints

For routes in this table, B means `/api/boards/{id}`. POST forms and JSON writes use the session CSRF token. The UUID of the authenticated account comes from Spring Security.

| Method and path | Caller and effect |
|---|---|
| GET /login, GET /register | Public authentication forms. |
| POST /register, POST /login, POST /logout | Create account, authenticate, invalidate session. |
| GET /, GET /dashboard | Redirect to or display the current member's boards. |
| POST /boards | Create a board with a title and background. |
| GET /boards/{id} | Any member can open the board. |
| POST /boards/{id}/delete | Owner deletes the board. |
| GET /profile, POST /profile | Read or update display name. |
| GET /invite/{token}, POST /invite | Review link after authentication and explicitly redeem. GET does not consume it. |
| GET B/members | Owner lists usernames, display names and board roles. |
| POST B/members | Owner sets username + role (editor, viewer or remove). |
| POST B/links, DELETE B/links | Owner issues a 30-day group link or a 7-day single-use link or cancels all links for the board. |
| GET B/snapshot | Returns the current drawing, role, revision, background and messages after checking membership. Used when the stream stops delivering frames. |
| GET B/events?tab=UUID | Authenticated SSE stream. State contains revision, role, drawing JSON, background and up to 200 recent chat entries. Presence contains active tabs, names and cursor positions. Revocation closes the stream. |
| POST B/preview | A connected editor or owner sends a temporary pen, highlighter or shape preview. The room relays it as an SSE preview event to other authorized tabs. It does not advance the revision or write to MySQL. A null object cancels the preview. |
| POST B/cursor | Member publishes tab, x and y. Coordinates are transient. |
| POST B/save or B/ops/replace | Owner/editor supplies objects, background, base and requestId. Stale revisions return 409. |
| POST B/ops/patch | Owner/editor supplies add (full objects), remove (IDs) and requestId for a gesture. |
| POST B/ops/chat | Any member supplies text and requestId. |
| GET B/versions, POST B/versions | Any member lists checkpoint metadata. An owner/editor captures the persisted drawing. |
| POST B/ops/restore | Owner/editor supplies checkpoint, base and requestId. Restore uses the same lock, validation and receipt rules. |

Accepted operation responses contain revision, duplicate, drawing and background. A replay reports the current authoritative state. No new mutation occurs. The client uses EventSource for downstream updates and fetch POSTs upstream. PNG export is browser-local.

## Fifteen viva questions

1. **Why Thymeleaf?** It renders authenticated HTML on the server and integrates with Spring MVC form actions and CSRF.
2. **Where is the frontend built?** Maven copies its resource tree to the classpath. Browser ES modules load directly.
3. **What identifies a signed-in user?** The session principal contains their account UUID. Login lookup uses the normalized username.
4. **How are passwords stored?** AccountService uses the configured BCrypt encoder with strength 11.
5. **Why a composite membership key?** One user has one role on any particular board and can belong to many boards.
6. **Who enforces viewer restrictions?** Services consult persisted membership before the operation. Viewers can chat.
7. **Why lock the board row?** Concurrent transactions must agree on one next revision and must not overwrite a simultaneous mutation.
8. **How can simultaneous strokes merge?** Patch requests change specific object IDs while holding the lock on the latest drawing.
9. **Why a base revision for full replace?** Replacing an entire drawing from an old snapshot could discard newer edits.
10. **How do retries avoid duplicate messages?** The request receipt and message commit together. A repeated operation key produces an acknowledgement.
11. **Why SSE?** Spring MVC can send updates over an HTTP response while ordinary CSRF-protected POSTs carry client changes.
12. **What happens after reconnect?** The server reads current membership and sends a fresh committed snapshot, then resumes updates.
13. **How is an invitation used once?** Issuance stores its digest and expiry. Redemption locks the board and invitation, changes membership and deletes the invitation in one transaction.
14. **What does restore overwrite?** It replaces drawing objects from a checkpoint and advances revision. It preserves chat and the current background.
15. **How is persistence tested?** Spring Boot and JUnit use a dedicated MySQL schema. Tests cover composite keys, permissions, session login, concurrent transactions, retry and retention.
