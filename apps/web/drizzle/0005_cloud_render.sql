CREATE TABLE `render_job` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`options` text NOT NULL,
	`file_name` text NOT NULL,
	`token_hash` text NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`stage` text DEFAULT 'Waiting for a render machine' NOT NULL,
	`error` text,
	`output_key` text,
	`upload_id` text,
	`size` integer,
	`mime` text,
	`duration_us` integer DEFAULT 0 NOT NULL,
	`heartbeat_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `render_ws_idx` ON `render_job` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `render_status_idx` ON `render_job` (`status`);