-- One dedicated empty offline database. Apply as the independent owner.
CREATE ROLE review_host NOLOGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE TABLE public.review_receipts (
  seq bigint PRIMARY KEY CHECK (seq > 0),
  previous text NOT NULL,
  original text NOT NULL,
  digest text UNIQUE NOT NULL
);
REVOKE ALL ON public.review_receipts FROM PUBLIC;
GRANT SELECT, INSERT ON public.review_receipts TO review_host;
