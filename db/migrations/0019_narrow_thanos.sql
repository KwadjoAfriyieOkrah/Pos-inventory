CREATE TABLE "stock_quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "stock_quarantine_quantity_check" CHECK ("stock_quarantine"."quantity" > 0),
	CONSTRAINT "stock_quarantine_status_check" CHECK ("stock_quarantine"."status" in ('held', 'released', 'destroyed')),
	CONSTRAINT "stock_quarantine_reason_length_check" CHECK (length("stock_quarantine"."reason") between 5 and 200),
	CONSTRAINT "stock_quarantine_decision_check" CHECK (("stock_quarantine"."status" = 'held' and "stock_quarantine"."decided_by" is null and "stock_quarantine"."decided_at" is null) or ("stock_quarantine"."status" <> 'held' and "stock_quarantine"."decided_by" is not null and "stock_quarantine"."decided_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD CONSTRAINT "stock_quarantine_branch_organization_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branches"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD CONSTRAINT "stock_quarantine_batch_branch_fk" FOREIGN KEY ("batch_id","branch_id") REFERENCES "public"."batches"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD CONSTRAINT "stock_quarantine_created_by_organization_fk" FOREIGN KEY ("created_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_quarantine" ADD CONSTRAINT "stock_quarantine_decided_by_organization_fk" FOREIGN KEY ("decided_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_quarantine_batch_status_idx" ON "stock_quarantine" USING btree ("batch_id","status");