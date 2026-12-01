ALTER TABLE "sale_voids" ADD COLUMN "kind" text DEFAULT 'void' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_voids" ADD COLUMN "confirmed_at_counter" boolean;--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD COLUMN "refund_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD CONSTRAINT "stock_quarantine_refund_branch_fk" FOREIGN KEY ("refund_id","branch_id") REFERENCES "public"."sale_voids"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_voids" ADD CONSTRAINT "sale_voids_kind_check" CHECK ("sale_voids"."kind" in ('void', 'refund'));--> statement-breakpoint
ALTER TABLE "sale_voids" ADD CONSTRAINT "sale_voids_refund_terminal_check" CHECK ("sale_voids"."kind" <> 'refund' or ("sale_voids"."status" = 'completed' and "sale_voids"."decision_for" is null));--> statement-breakpoint
ALTER TABLE "sale_voids" ADD CONSTRAINT "sale_voids_refund_confirmed_at_counter_check" CHECK ("sale_voids"."kind" <> 'refund' or "sale_voids"."confirmed_at_counter" is true);