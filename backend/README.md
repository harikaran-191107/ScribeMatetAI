# ScribeMate AI production service

Deployable Express service for the ScribeMate AI frontend and API. It serves the
frontend and extracts and persistently stores PDF, DOCX, and TXT uploads.

Uploaded files are stored in `database/uploads/`. Their metadata and extracted text
are stored in the SQLite database at `database/scribemate.sqlite`.

## Run

```powershell
cd backend
npm install
npm start
```

The service listens on port `3000` locally and binds to all interfaces for cloud
hosting. Set `PORT` when the hosting provider supplies a port.

## Endpoints

- `GET /api/health` returns the service status.
- `POST /api/extract` accepts a multipart form upload in the `file` field.
- `GET /api/documents` lists saved documents.
- `GET /api/documents/:id` returns one saved document and its extracted text.
- `DELETE /api/documents/:id` removes a saved document and its stored file.

Uploads are limited to 10 MB. Files that fail extraction are removed automatically.

## Production deployment

From the repository root, configure the hosting provider as follows:

- Build command: `cd backend && npm ci`
- Start command: `node backend/server.js`
- Health check: `/api/health`
- Persistent disk: mount it at `database` so SQLite records and uploaded files survive redeploys.

The service can run without a persistent disk, but uploaded documents and the SQLite
database will be lost when an ephemeral instance is replaced.
