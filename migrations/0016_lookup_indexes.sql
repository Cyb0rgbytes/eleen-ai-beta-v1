-- Lookups that read a whole table (found with EXPLAIN QUERY PLAN). D1 bills
-- and waits for every row read, and these grew with everyone's data.

-- SQLite looks these up each time a chat, folder, message or user is deleted.
CREATE INDEX conversations_folder ON conversations (folder_id) WHERE folder_id IS NOT NULL;
CREATE INDEX artifacts_conversation ON artifacts (conversation_id);
CREATE INDEX scheduled_tasks_conversation ON scheduled_tasks (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX memory_entries_source ON memory_entries (source_message_id) WHERE source_message_id IS NOT NULL;
CREATE INDEX project_files_user ON project_files (user_id);

-- The daily purge of deleted chats, and the 5-minute sweep of running jobs.
CREATE INDEX conversations_deleted ON conversations (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX media_jobs_running ON media_jobs (created_at) WHERE status = 'running';
