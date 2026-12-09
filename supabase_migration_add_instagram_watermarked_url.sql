-- Adds a column to store an Instagram-specific, size-reduced copy of each
-- report's watermarked video. Confirmed directly: Instagram's Content
-- Publishing API fails on real 30-45MB report videos with an internal "OIL"
-- storage error, while a ~14MB clip of the identical encoding uploads
-- cleanly. The watermark worker now generates this smaller copy whenever
-- the full-size file is over 15MB, used only for Instagram distribution --
-- every other platform keeps the full-quality original.
alter table reports add column if not exists instagram_watermarked_url text;
