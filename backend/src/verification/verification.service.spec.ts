import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { SharesService } from '../shares/shares.service.js';
import { VerificationService } from './verification.service.js';

const makeService = (studentClass: string, assessmentClass = 'pgA', detectedStudentCode: string | null = 'A-1') => {
  const prisma = {
    recognizedResult: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'result-1',
        paper_id: 'paper-1',
        detected_score: 85,
        detected_student_code: detectedStudentCode,
        ScannedPaper: {
          id: 'paper-1',
          Student: { student_code: 'A-1', class_name: studentClass },
          Assessment: {
            id: 'assessment-a',
            class_name: assessmentClass,
            max_score: 100,
          },
          ScanBatch: {
            Assessment: {
              id: 'assessment-b',
              class_name: 'pgB',
              max_score: 100,
            },
          },
        },
      }),
      update: vi.fn(),
    },
    student: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'student-1',
        student_code: 'A-1',
        class_name: studentClass,
      }),
    },
    grade: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'grade-1' }),
      update: vi.fn(),
    },
    scannedPaper: { update: vi.fn() },
    verificationLog: { create: vi.fn() },
  };
  const sharesService = { getCollaboratorIds: vi.fn() };
  const service = new VerificationService(
    prisma as unknown as PrismaService,
    sharesService as unknown as SharesService
  );
  return { service, prisma };
};

describe('VerificationService.approveResult', () => {
  it('approves a student against the paper assessment rather than the batch assessment', async () => {
    const { service, prisma } = makeService('pgA');

    await service.approveResult('result-1', 'teacher-1');

    expect(prisma.grade.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assessment_id: 'assessment-a' }),
    });
  });

  it('uses the matched paper student when OCR did not detect a student code', async () => {
    const { service, prisma } = makeService('pgA', 'pgA', null);

    await service.approveResult('result-1', 'teacher-1');

    expect(prisma.recognizedResult.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      include: { ScannedPaper: { include: expect.objectContaining({ Student: true }) } },
    }));
    expect(prisma.student.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([{ student_code: 'A-1' }]),
      }),
    }));
    expect(prisma.grade.create).toHaveBeenCalled();
  });

  it('overwrites an existing grade when approving a duplicate paper', async () => {
    const { service, prisma } = makeService('pgA');
    prisma.grade.findFirst.mockResolvedValue({ id: 'existing-grade' });
    prisma.grade.update.mockResolvedValue({ id: 'existing-grade' });

    await service.approveResult('result-1', 'teacher-1');

    expect(prisma.grade.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'existing-grade' },
      data: expect.objectContaining({ score: 85 }),
    }));
    expect(prisma.grade.create).not.toHaveBeenCalled();
  });

  it('rejects approval when the student belongs to a different class', async () => {
    const { service, prisma } = makeService('pgB');

    await expect(service.approveResult('result-1', 'teacher-1'))
      .rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.grade.create).not.toHaveBeenCalled();
  });

  it('treats punctuation and case differences in class names as the same class', async () => {
    const { service, prisma } = makeService('PG-B', 'pgb');

    await service.approveResult('result-1', 'teacher-1');

    expect(prisma.grade.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assessment_id: 'assessment-a' }),
    });
  });
});
