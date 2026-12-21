-- TitanApt D1 migration (SQLite)
-- Converted from PostgreSQL schema for Cloudflare D1 deployment
-- Fresh start (Plan B): no data migration from existing PostgreSQL

-- ============================================
-- Enums (SQLite uses TEXT with application-level validation via Prisma)
-- ============================================

-- ============================================
-- User
-- ============================================
CREATE TABLE IF NOT EXISTS "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "emailOriginal" TEXT NOT NULL,
    "emailNormalized" TEXT NOT NULL UNIQUE,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'LEARNER',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" DATETIME
);

CREATE INDEX IF NOT EXISTS "User_role_idx" ON "User"("role");

-- ============================================
-- UserProfile
-- ============================================
CREATE TABLE IF NOT EXISTS "UserProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL UNIQUE,
    "displayName" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "targetExam" TEXT,
    "dailyGoal" INTEGER NOT NULL DEFAULT 10,
    "theme" TEXT NOT NULL DEFAULT 'dark',
    "accent" TEXT NOT NULL DEFAULT 'orange',
    "avatarPath" TEXT,
    "avatarData" BLOB,
    "avatarMime" TEXT,
    "studyTargetMinutes" INTEGER NOT NULL DEFAULT 25,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- ============================================
-- Session
-- ============================================
CREATE TABLE IF NOT EXISTS "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL UNIQUE,
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");

-- ============================================
-- Topic
-- ============================================
CREATE TABLE IF NOT EXISTS "Topic" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL UNIQUE,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "isPublished" BOOLEAN NOT NULL DEFAULT 0,
    "sourceNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "Topic_subject_order_idx" ON "Topic"("subject", "order");

-- ============================================
-- Lesson
-- ============================================
CREATE TABLE IF NOT EXISTS "Lesson" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "topicId" TEXT NOT NULL,
    "slug" TEXT NOT NULL UNIQUE,
    "title" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'BEGINNER',
    "order" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "objective" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "analogy" TEXT,
    "workedExamples" JSON NOT NULL,
    "rule" JSON NOT NULL,
    "mistakes" JSON NOT NULL,
    "memoryTip" TEXT NOT NULL,
    "practice" JSON NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "reviewer" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Lesson_topicId_order_idx" ON "Lesson"("topicId", "order");
CREATE INDEX IF NOT EXISTS "Lesson_status_idx" ON "Lesson"("status");

-- ============================================
-- LessonCheckpoint
-- ============================================
CREATE TABLE IF NOT EXISTS "LessonCheckpoint" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "lessonId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "LessonCheckpoint_lessonId_questionId_key" ON "LessonCheckpoint"("lessonId", "questionId");
CREATE UNIQUE INDEX IF NOT EXISTS "LessonCheckpoint_lessonId_position_key" ON "LessonCheckpoint"("lessonId", "position");

-- ============================================
-- Question
-- ============================================
CREATE TABLE IF NOT EXISTS "Question" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "topicId" TEXT NOT NULL,
    "stem" TEXT NOT NULL,
    "statement" TEXT,
    "explanation" TEXT NOT NULL,
    "reasoning" TEXT,
    "steps" JSON NOT NULL,
    "shortcuts" TEXT,
    "difficulty" TEXT NOT NULL,
    "difficultyBasis" TEXT NOT NULL,
    "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "fingerprint" TEXT NOT NULL,
    "sourceDocument" TEXT NOT NULL,
    "sourcePage" INTEGER NOT NULL,
    "sourceKey" TEXT NOT NULL UNIQUE,
    "sourceCheck" TEXT,
    "companyTags" TEXT NOT NULL DEFAULT '',
    "correctOptionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("correctOptionId") REFERENCES "QuestionOption"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Question_topicId_difficulty_reviewStatus_idx" ON "Question"("topicId", "difficulty", "reviewStatus");
CREATE INDEX IF NOT EXISTS "Question_reviewStatus_idx" ON "Question"("reviewStatus");
CREATE INDEX IF NOT EXISTS "Question_fingerprint_idx" ON "Question"("fingerprint");

-- ============================================
-- QuestionOption
-- ============================================
CREATE TABLE IF NOT EXISTS "QuestionOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "questionId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "QuestionOption_questionId_label_key" ON "QuestionOption"("questionId", "label");

-- ============================================
-- QuestionAttempt
-- ============================================
CREATE TABLE IF NOT EXISTS "QuestionAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL,
    "answeredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER,
    "idempotencyKey" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'PRACTICE',
    "practiceSessionId" TEXT,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("selectedOptionId") REFERENCES "QuestionOption"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("practiceSessionId") REFERENCES "PracticeSession"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "QuestionAttempt_userId_idempotencyKey_key" ON "QuestionAttempt"("userId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "QuestionAttempt_userId_answeredAt_idx" ON "QuestionAttempt"("userId", "answeredAt");
CREATE INDEX IF NOT EXISTS "QuestionAttempt_questionId_idx" ON "QuestionAttempt"("questionId");
CREATE INDEX IF NOT EXISTS "QuestionAttempt_userId_questionId_answeredAt_idx" ON "QuestionAttempt"("userId", "questionId", "answeredAt");

-- ============================================
-- PracticeSession
-- ============================================
CREATE TABLE IF NOT EXISTS "PracticeSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "filters" JSON NOT NULL,
    "questionCount" INTEGER NOT NULL,
    "timeLimitMinutes" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PracticeSession_userId_createdAt_idx" ON "PracticeSession"("userId", "createdAt");

-- ============================================
-- PracticeSessionQuestion
-- ============================================
CREATE TABLE IF NOT EXISTS "PracticeSessionQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "answeredAt" DATETIME,
    "selectedOptionId" TEXT,
    FOREIGN KEY ("sessionId") REFERENCES "PracticeSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("selectedOptionId") REFERENCES "QuestionOption"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PracticeSessionQuestion_sessionId_questionId_key" ON "PracticeSessionQuestion"("sessionId", "questionId");
CREATE UNIQUE INDEX IF NOT EXISTS "PracticeSessionQuestion_sessionId_position_key" ON "PracticeSessionQuestion"("sessionId", "position");

-- ============================================
-- MockTest
-- ============================================
CREATE TABLE IF NOT EXISTS "MockTest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL UNIQUE,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "sections" JSON NOT NULL,
    "marking" JSON NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sourceNote" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "MockTest_status_idx" ON "MockTest"("status");

-- ============================================
-- MockTestAttempt
-- ============================================
CREATE TABLE IF NOT EXISTS "MockTestAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "mockTestId" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadlineAt" DATETIME NOT NULL,
    "submittedAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "score" INTEGER,
    "maxScore" INTEGER,
    "percentage" REAL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("mockTestId") REFERENCES "MockTest"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "MockTestAttempt_userId_startedAt_idx" ON "MockTestAttempt"("userId", "startedAt");
CREATE INDEX IF NOT EXISTS "MockTestAttempt_mockTestId_idx" ON "MockTestAttempt"("mockTestId");

-- ============================================
-- MockAttemptQuestion
-- ============================================
CREATE TABLE IF NOT EXISTS "MockAttemptQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "selectedOptionId" TEXT,
    "answeredAt" DATETIME,
    FOREIGN KEY ("attemptId") REFERENCES "MockTestAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("selectedOptionId") REFERENCES "QuestionOption"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "MockAttemptQuestion_attemptId_questionId_key" ON "MockAttemptQuestion"("attemptId", "questionId");
CREATE UNIQUE INDEX IF NOT EXISTS "MockAttemptQuestion_attemptId_position_key" ON "MockAttemptQuestion"("attemptId", "position");

-- ============================================
-- Bookmark
-- ============================================
CREATE TABLE IF NOT EXISTS "Bookmark" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "Bookmark_userId_questionId_key" ON "Bookmark"("userId", "questionId");
CREATE INDEX IF NOT EXISTS "Bookmark_userId_createdAt_idx" ON "Bookmark"("userId", "createdAt");

-- ============================================
-- UserProgress
-- ============================================
CREATE TABLE IF NOT EXISTS "UserProgress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "bestScore" INTEGER NOT NULL DEFAULT 0,
    "attemptsCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserProgress_userId_lessonId_key" ON "UserProgress"("userId", "lessonId");
CREATE INDEX IF NOT EXISTS "UserProgress_userId_status_idx" ON "UserProgress"("userId", "status");

-- ============================================
-- Company
-- ============================================
CREATE TABLE IF NOT EXISTS "Company" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL UNIQUE,
    "name" TEXT NOT NULL,
    "initials" TEXT NOT NULL,
    "overview" TEXT NOT NULL,
    "website" TEXT,
    "headquarters" TEXT,
    "founded" TEXT,
    "parent" TEXT,
    "mainBusiness" TEXT,
    "industries" TEXT,
    "technology" TEXT,
    "platforms" TEXT,
    "careersUrl" TEXT,
    "logoSource" TEXT,
    "logoStatus" TEXT NOT NULL DEFAULT 'Official logo not supplied; initials fallback in use.',
    "sourceNote" TEXT NOT NULL,
    "verifiedAt" DATETIME NOT NULL,
    "topicSlugs" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "Company_order_idx" ON "Company"("order");

-- ============================================
-- ImportSource
-- ============================================
CREATE TABLE IF NOT EXISTS "ImportSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "relativePath" TEXT NOT NULL,
    "checksum" TEXT NOT NULL UNIQUE,
    "pageCount" INTEGER NOT NULL,
    "extractionStatus" TEXT NOT NULL,
    "licensingNote" TEXT NOT NULL,
    "importStatus" TEXT NOT NULL DEFAULT 'registered',
    "lastImportedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- ImportJob
-- ============================================
CREATE TABLE IF NOT EXISTS "ImportJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "warnings" JSON NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "processedPages" INTEGER NOT NULL DEFAULT 0,
    "candidateCount" INTEGER NOT NULL DEFAULT 0,
    "approvedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    FOREIGN KEY ("sourceId") REFERENCES "ImportSource"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "ImportJob_status_idx" ON "ImportJob"("status");
CREATE INDEX IF NOT EXISTS "ImportJob_startedAt_idx" ON "ImportJob"("startedAt");

-- ============================================
-- RawPage
-- ============================================
CREATE TABLE IF NOT EXISTS "RawPage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "pageNumber" INTEGER NOT NULL,
    "rawText" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("sourceId") REFERENCES "ImportSource"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "RawPage_sourceId_pageNumber_key" ON "RawPage"("sourceId", "pageNumber");

-- ============================================
-- CandidateQuestion
-- ============================================
CREATE TABLE IF NOT EXISTS "CandidateQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourcePage" INTEGER NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "stem" TEXT NOT NULL,
    "options" JSON NOT NULL,
    "correctLabel" TEXT,
    "explanation" TEXT,
    "status" TEXT NOT NULL DEFAULT 'needs_review',
    "warnings" JSON NOT NULL,
    "fingerprint" TEXT,
    "questionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("jobId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("sourceId") REFERENCES "ImportSource"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CandidateQuestion_jobId_sourceKey_key" ON "CandidateQuestion"("jobId", "sourceKey");

-- ============================================
-- QuestionFlag
-- ============================================
CREATE TABLE IF NOT EXISTS "QuestionFlag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "QuestionFlag_status_createdAt_idx" ON "QuestionFlag"("status", "createdAt");

-- ============================================
-- AdminAuditLog
-- ============================================
CREATE TABLE IF NOT EXISTS "AdminAuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_actorId_idx" ON "AdminAuditLog"("actorId");

-- ============================================
-- ResourceChecklistProgress
-- ============================================
CREATE TABLE IF NOT EXISTS "ResourceChecklistProgress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "completedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ResourceChecklistProgress_userId_itemKey_key" ON "ResourceChecklistProgress"("userId", "itemKey");
CREATE INDEX IF NOT EXISTS "ResourceChecklistProgress_userId_idx" ON "ResourceChecklistProgress"("userId");

-- ============================================
-- LearningChapterProgress
-- ============================================
CREATE TABLE IF NOT EXISTS "LearningChapterProgress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "volumeSlug" TEXT NOT NULL,
    "chapterKey" TEXT NOT NULL,
    "completedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "LearningChapterProgress_userId_volumeSlug_chapterKey_key" ON "LearningChapterProgress"("userId", "volumeSlug", "chapterKey");
CREATE INDEX IF NOT EXISTS "LearningChapterProgress_userId_volumeSlug_idx" ON "LearningChapterProgress"("userId", "volumeSlug");

-- ============================================
-- StreakDay
-- ============================================
CREATE TABLE IF NOT EXISTS "StreakDay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "solvedCount" INTEGER NOT NULL DEFAULT 0,
    "lessonsCount" INTEGER NOT NULL DEFAULT 0,
    "mocksCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "StreakDay_userId_dayKey_key" ON "StreakDay"("userId", "dayKey");
CREATE INDEX IF NOT EXISTS "StreakDay_userId_updatedAt_idx" ON "StreakDay"("userId", "updatedAt");

-- ============================================
-- StudyDay
-- ============================================
CREATE TABLE IF NOT EXISTS "StudyDay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "targetMinutes" INTEGER NOT NULL DEFAULT 25,
    "secondsTotal" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudyDay_userId_dayKey_key" ON "StudyDay"("userId", "dayKey");
CREATE INDEX IF NOT EXISTS "StudyDay_userId_updatedAt_idx" ON "StudyDay"("userId", "updatedAt");

-- ============================================
-- StudySession
-- ============================================
CREATE TABLE IF NOT EXISTS "StudySession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accumulatedSeconds" INTEGER NOT NULL DEFAULT 0,
    "endedAt" DATETIME,
    "source" TEXT NOT NULL DEFAULT 'cracktime',
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "StudySession_userId_dayKey_idx" ON "StudySession"("userId", "dayKey");
CREATE INDEX IF NOT EXISTS "StudySession_userId_status_idx" ON "StudySession"("userId", "status");
CREATE INDEX IF NOT EXISTS "StudySession_userId_startedAt_idx" ON "StudySession"("userId", "startedAt");
