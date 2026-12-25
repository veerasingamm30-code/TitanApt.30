-- Prisma schema stores these legacy tag lists as comma-separated TEXT values
-- (`String @default("")`), but the init migration created them as TEXT[].
-- Convert any existing PostgreSQL arrays in place without losing tag data.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'Company'
      AND column_name = 'topicSlugs'
      AND data_type = 'ARRAY'
  ) THEN
    ALTER TABLE "Company" ALTER COLUMN "topicSlugs" DROP DEFAULT;
    ALTER TABLE "Company"
      ALTER COLUMN "topicSlugs" TYPE TEXT USING array_to_string("topicSlugs", ',');
  END IF;
  ALTER TABLE "Company" ALTER COLUMN "topicSlugs" SET DEFAULT '';

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'Question'
      AND column_name = 'companyTags'
      AND data_type = 'ARRAY'
  ) THEN
    ALTER TABLE "Question" ALTER COLUMN "companyTags" DROP DEFAULT;
    ALTER TABLE "Question"
      ALTER COLUMN "companyTags" TYPE TEXT USING array_to_string("companyTags", ',');
  END IF;
  ALTER TABLE "Question" ALTER COLUMN "companyTags" SET DEFAULT '';
END $$;
