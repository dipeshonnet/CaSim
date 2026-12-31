CREATE TABLE records (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  document TEXT NOT NULL CHECK (json_valid(document)),
  PRIMARY KEY (kind, id)
);
CREATE UNIQUE INDEX account_email ON records (json_extract(document, '$.email')) WHERE kind = 'users';
CREATE UNIQUE INDEX case_version ON records (
  json_extract(document, '$.caseId'), json_extract(document, '$.version')
) WHERE kind = 'releases';
