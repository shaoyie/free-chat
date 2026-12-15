CREATE TABLE IF NOT EXISTS config (id int PRIMARY KEY, verifier char(64) NOT NULL);
CREATE TABLE IF NOT EXISTS users (
 id char(36) PRIMARY KEY, username varchar(32) NOT NULL UNIQUE, display varchar(60) NOT NULL,
 passwordHash varchar(160) NOT NULL, pub char(44) NOT NULL, vault json NOT NULL, lang char(2) NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 token char(64) PRIMARY KEY, uid char(36) NOT NULL, expires datetime NOT NULL, KEY(uid), KEY(expires)
);
CREATE TABLE IF NOT EXISTS rooms (
 id char(36) PRIMARY KEY, name varchar(80) NOT NULL, about varchar(400) NOT NULL DEFAULT '',
 kind enum('direct','private','public') NOT NULL, pairId varchar(80) UNIQUE,
 epoch int NOT NULL DEFAULT 1, seq int unsigned NOT NULL DEFAULT 0,
 updated datetime(3) DEFAULT CURRENT_TIMESTAMP(3)
);
CREATE TABLE IF NOT EXISTS members (
 room char(36), uid char(36), role enum('owner','admin','member','invited') NOT NULL,
 firstSeq int unsigned NOT NULL, readSeq int unsigned NOT NULL, PRIMARY KEY(room,uid), KEY(uid),
 FOREIGN KEY(room) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS envelopes (
 room char(36), epoch int, uid char(36), box varchar(256) NOT NULL, commitment char(44) NOT NULL,
 PRIMARY KEY(room,uid,epoch), FOREIGN KEY(room,uid) REFERENCES members(room,uid) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS messages (
 id bigint unsigned AUTO_INCREMENT PRIMARY KEY, room char(36) NOT NULL, seq int unsigned NOT NULL,
 sender char(36) NOT NULL, mid char(36) NOT NULL, epoch int NOT NULL, kind enum('text','image','sticker') NOT NULL,
 body mediumtext NOT NULL, fingerprint char(64) NOT NULL, sent datetime(3) DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY(room,seq), UNIQUE KEY(sender,mid), FOREIGN KEY(room) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS message_changes (
 room char(36) NOT NULL, seq int unsigned NOT NULL, revision bigint unsigned NOT NULL,
 recalled boolean NOT NULL, PRIMARY KEY(room,seq), UNIQUE KEY(room,revision),
 FOREIGN KEY(room,seq) REFERENCES messages(room,seq) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS media (
 messageId bigint unsigned PRIMARY KEY, thumb mediumblob NOT NULL, fullImage longblob NOT NULL,
 FOREIGN KEY(messageId) REFERENCES messages(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS packs (packId varchar(80) PRIMARY KEY, manifest json NOT NULL);
CREATE TABLE IF NOT EXISTS stickers (hash char(64) PRIMARY KEY, data mediumblob NOT NULL);
