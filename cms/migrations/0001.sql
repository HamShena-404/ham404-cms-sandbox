CREATE TABLE revisions (
  kind TEXT NOT NULL CHECK (kind IN ('prompt','character','guide')),
  id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  payload TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (kind, id, version)
);
CREATE TABLE deployments (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  content_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('preview','production')),
  head TEXT NOT NULL,
  plan TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('planned','committing','committed','conflict','unknown')),
  commit_sha TEXT,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX deployments_content ON deployments(kind,content_id,version,target);
ALTER TABLE deployments ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
CREATE TABLE imports (kind TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(kind,id));
