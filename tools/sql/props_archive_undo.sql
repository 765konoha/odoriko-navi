-- 一括アーカイブを元に戻す(取り消した受け渡し予定は戻らない)
-- '...' に、アーカイブのときに出た「戻すときの時刻」をそのまま貼る
update prop_items
   set is_archived = false, updated_at = now()
 where is_archived
   and updated_at = '2026-12-10 12:34:56.789012+00';
