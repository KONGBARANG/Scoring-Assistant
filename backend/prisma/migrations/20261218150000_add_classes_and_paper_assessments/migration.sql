CREATE TABLE "SchoolClass" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchoolClass_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SchoolClass_created_by_name_key"
ON "SchoolClass"("created_by", "name");

INSERT INTO "SchoolClass" ("id", "name", "created_by")
SELECT gen_random_uuid()::text, "class_name", "created_by"
FROM "Student"
WHERE "created_by" IS NOT NULL AND btrim("class_name") <> ''
GROUP BY "class_name", "created_by";

ALTER TABLE "ScannedPaper"
ADD COLUMN "assessment_id" TEXT;

CREATE INDEX "ScannedPaper_assessment_id_idx"
ON "ScannedPaper"("assessment_id");

ALTER TABLE "ScannedPaper"
ADD CONSTRAINT "ScannedPaper_assessment_id_fkey"
FOREIGN KEY ("assessment_id") REFERENCES "Assessment"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RecognizedResult"
ADD COLUMN "detected_student_name" TEXT,
ADD COLUMN "detected_gender" TEXT,
ADD COLUMN "match_type" TEXT;
