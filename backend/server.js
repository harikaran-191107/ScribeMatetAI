const crypto = require('crypto');
const cors = require('cors');
const express = require('express');
const fs = require('fs');
const mammoth = require('mammoth');
const multer = require('multer');
const path = require('path');
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const { DatabaseSync } = require('node:sqlite');

const app = express();
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const allowedExtensions = new Set(['.pdf', '.docx', '.txt']);
const databaseDirectory = path.resolve(__dirname, '..', 'database');
const uploadsDirectory = path.join(databaseDirectory, 'uploads');
const databasePath = path.join(databaseDirectory, 'scribemate.sqlite');
const frontendDirectory = path.resolve(__dirname, '..', 'Frontend');

fs.mkdirSync(uploadsDirectory, { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL UNIQUE,
    file_path TEXT NOT NULL,
    mime_type TEXT,
    extension TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    extracted_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const insertDocument = database.prepare(`
  INSERT INTO documents (
    original_name, stored_name, file_path, mime_type, extension,
    file_size, extracted_text
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const selectDocument = database.prepare(`
  SELECT id, original_name AS filename, mime_type AS mimeType,
    extension, file_size AS fileSize, extracted_text AS text, created_at AS createdAt
  FROM documents WHERE id = ?
`);
const selectDocuments = database.prepare(`
  SELECT id, original_name AS filename, mime_type AS mimeType,
    extension, file_size AS fileSize, created_at AS createdAt
  FROM documents ORDER BY created_at DESC, id DESC
`);
const deleteDocument = database.prepare('DELETE FROM documents WHERE id = ?');

async function extractPdfText(fileBuffer) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fileBuffer) }).promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(' '));
  }

  return pages.join('\n\n');
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => callback(null, uploadsDirectory),
    filename: (_request, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase();
      callback(null, `${crypto.randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    const extension = file.originalname.slice(file.originalname.lastIndexOf('.')).toLowerCase();
    if (!allowedExtensions.has(extension)) {
      callback(new Error('Only PDF, DOCX, and TXT files are supported.'));
      return;
    }
    callback(null, true);
  }
});

app.use(cors({
  origin: process.env.CORS_ORIGIN || true
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(frontendDirectory, { extensions: ['html'] }));

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok', service: 'scribemate-ai-backend', database: 'ok' });
});

app.get('/api/documents', (_request, response) => {
  response.json({ documents: selectDocuments.all() });
});

app.get('/api/documents/:id', (request, response) => {
  const document = selectDocument.get(Number(request.params.id));
  if (!document) {
    response.status(404).json({ error: 'Document not found.' });
    return;
  }
  response.json({ document });
});

app.delete('/api/documents/:id', async (request, response, next) => {
  try {
    const document = database.prepare(
      'SELECT stored_name FROM documents WHERE id = ?'
    ).get(Number(request.params.id));

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    deleteDocument.run(Number(request.params.id));
    await fs.promises.rm(path.join(uploadsDirectory, document.stored_name), { force: true });
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post('/api/extract', upload.single('file'), async (request, response, next) => {
  if (!request.file) {
    response.status(400).json({ error: 'Attach a file using the "file" field.' });
    return;
  }

  try {
    const extension = path.extname(request.file.originalname).toLowerCase();
    const fileBuffer = await fs.promises.readFile(request.file.path);
    let text;

    if (extension === '.pdf') {
      text = await extractPdfText(fileBuffer);
    } else if (extension === '.docx') {
      const result = await mammoth.extractRawText({ buffer: fileBuffer });
      text = result.value;
    } else {
      text = fileBuffer.toString('utf8');
    }

    const storedName = path.basename(request.file.path);
    const documentPath = path.relative(databaseDirectory, request.file.path);
    const databaseResult = insertDocument.run(
      request.file.originalname,
      storedName,
      documentPath,
      request.file.mimetype,
      extension,
      request.file.size,
      text.trim()
    );

    response.json({
      id: Number(databaseResult.lastInsertRowid),
      filename: request.file.originalname,
      text: text.trim()
    });
  } catch (error) {
    if (request.file?.path) {
      await fs.promises.rm(request.file.path, { force: true }).catch(() => {});
    }
    next(error);
  }
});

app.use((error, _request, response, _next) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    response.status(413).json({ error: 'Files must be 10 MB or smaller.' });
    return;
  }

  if (error.message === 'Only PDF, DOCX, and TXT files are supported.') {
    response.status(415).json({ error: error.message });
    return;
  }

  console.error(error);
  response.status(500).json({ error: 'The file could not be extracted.' });
});

app.get('*', (_request, response, next) => {
  if (_request.path.startsWith('/api/')) {
    next();
    return;
  }
  response.sendFile(path.join(frontendDirectory, 'index.html'));
});

app.listen(port, host, () => {
  console.log(`ScribeMate AI listening on ${host}:${port}`);
});
