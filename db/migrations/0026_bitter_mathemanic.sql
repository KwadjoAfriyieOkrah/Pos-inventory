CREATE TABLE "refund_acknowledgements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"acknowledged_by" uuid NOT NULL,
	"note" text NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_acknowledgements_note_check" CHECK (length("refund_acknowledgements"."note") between 5 and 200)
);
--> statement-breakpoint
ALTER TABLE "refund_acknowledgements" ADD CONSTRAINT "refund_acknowledgements_branch_organization_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branches"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_acknowledgements" ADD CONSTRAINT "refund_acknowledgements_refund_branch_fk" FOREIGN KEY ("refund_id","branch_id") REFERENCES "public"."sale_voids"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_acknowledgements" ADD CONSTRAINT "refund_acknowledgements_acknowledged_by_organization_fk" FOREIGN KEY ("acknowledged_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refund_acknowledgements_refund_unique" ON "refund_acknowledgements" USING btree ("refund_id");