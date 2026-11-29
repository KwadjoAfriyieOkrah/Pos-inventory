CREATE TABLE "money_back_acknowledgements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"money_back_id" uuid NOT NULL,
	"acknowledged_by" uuid NOT NULL,
	"note" text NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_back_acknowledgements_note_check" CHECK (length("money_back_acknowledgements"."note") between 5 and 200)
);
--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_id_branch_id_unique" UNIQUE("id","branch_id");--> statement-breakpoint
ALTER TABLE "money_back_acknowledgements" ADD CONSTRAINT "money_back_acknowledgements_branch_organization_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branches"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_back_acknowledgements" ADD CONSTRAINT "money_back_acknowledgements_money_back_branch_fk" FOREIGN KEY ("money_back_id","branch_id") REFERENCES "public"."sale_money_backs"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_back_acknowledgements" ADD CONSTRAINT "money_back_acknowledgements_acknowledged_by_organization_fk" FOREIGN KEY ("acknowledged_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "money_back_acknowledgements_money_back_unique" ON "money_back_acknowledgements" USING btree ("money_back_id");