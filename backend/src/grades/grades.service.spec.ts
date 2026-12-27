import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { SharesService } from '../shares/shares.service.js';
import { GradesService } from './grades.service.js';

describe('GradesService.exportGrades', () => {
  it('returns a valid Excel workbook buffer', async () => {
    const prisma = {
      grade: {
        findMany: vi.fn().mockResolvedValue([
          {
            Student: { student_code: 'STU-1', name: 'Student One' },
            Assessment: { name: 'pgb - Midterm Exam', Subject: { name: 'Math' } },
            score: 80,
            percentage: 80,
            status: 'VERIFIED',
            verified_at: new Date('2026-01-01T00:00:00.000Z'),
          },
        ]),
      },
    };
    const service = new GradesService(
      prisma as unknown as PrismaService,
      { getCollaboratorIds: vi.fn() } as unknown as SharesService
    );

    const workbook = await service.exportGrades('pgb', 'Midterm', { role: 'ADMIN' });
    const bytes = Buffer.from(workbook);

    expect(bytes.subarray(0, 2).toString('ascii')).toBe('PK');
  });
});

describe('GradesService.deleteGrade', () => {
  it('deletes the grade and its verification history in one transaction', async () => {
    const transaction = {
      grade: {
        findFirst: vi.fn().mockResolvedValue({ id: 'grade-1' }),
        delete: vi.fn().mockResolvedValue({ id: 'grade-1' })
      },
      verificationLog: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 })
      }
    };
    const prisma = {
      $transaction: vi.fn(async callback => callback(transaction))
    };
    const service = new GradesService(
      prisma as unknown as PrismaService,
      { getCollaboratorIds: vi.fn() } as unknown as SharesService
    );

    await expect(service.deleteGrade('grade-1', { role: 'ADMIN' })).resolves.toEqual({ success: true });

    expect(transaction.verificationLog.deleteMany).toHaveBeenCalledWith({ where: { grade_id: 'grade-1' } });
    expect(transaction.grade.delete).toHaveBeenCalledWith({ where: { id: 'grade-1' } });
  });

  it('does not delete a grade the user cannot access', async () => {
    const transaction = {
      grade: {
        findFirst: vi.fn().mockResolvedValue(null),
        delete: vi.fn()
      },
      verificationLog: {
        deleteMany: vi.fn()
      }
    };
    const prisma = {
      $transaction: vi.fn(async callback => callback(transaction))
    };
    const service = new GradesService(
      prisma as unknown as PrismaService,
      { getCollaboratorIds: vi.fn().mockResolvedValue(['user-1']) } as unknown as SharesService
    );

    await expect(service.deleteGrade('grade-1', { role: 'TEACHER', userId: 'user-1' }))
      .rejects.toBeInstanceOf(NotFoundException);

    expect(transaction.verificationLog.deleteMany).not.toHaveBeenCalled();
    expect(transaction.grade.delete).not.toHaveBeenCalled();
  });
});
