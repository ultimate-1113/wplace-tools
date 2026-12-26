-- Keep large .wplace bodies and link-only shares out of the catalog scan.
CREATE INDEX templates_public_catalog ON templates(official DESC, name, id)
WHERE official=1 OR listed=1;
