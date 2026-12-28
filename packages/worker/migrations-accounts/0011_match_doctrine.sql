-- GH-3305 (GH-1383): the match record keeps each side's doctrine pick, so a tester's answers can be matched to games.
-- A nullable column: a seat with no pick (every seat while DOCTRINES_OPEN is false) reads NULL, and every row written
-- before this migration does too. It holds a shipped doctrine id (`DOCTRINE_IDS`), never text a person typed. 0010 is
-- left for the room-gap migration that claims it elsewhere.
ALTER TABLE match_seat ADD COLUMN doctrine TEXT;
