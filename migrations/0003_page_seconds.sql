-- How long each page stays on a TV, per page. NULL: the TV's default (screens.page_seconds).
ALTER TABLE screen_pages ADD COLUMN seconds INTEGER CHECK (seconds IS NULL OR seconds BETWEEN 10 AND 600);
