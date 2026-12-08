-- A company's own rights for the built-in HR, Payroll and Employee roles.
-- No row means the role keeps its standard rights. Administrators are never changed.
CREATE TABLE IF NOT EXISTS role_rights (
  company_id INTEGER NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL CHECK (role IN ('hr','payroll','employee')),
  permissions TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, role)
);
