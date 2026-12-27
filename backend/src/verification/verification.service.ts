import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SharesService } from '../shares/shares.service.js';

@Injectable()
export class VerificationService {
  constructor(
    private prisma: PrismaService,
    private sharesService: SharesService,
  ) {}

  async approveResult(resultId: string, userId: string, finalScore?: number, finalStudentCode?: string) {
    const result = await this.prisma.recognizedResult.findUnique({
      where: { id: resultId },
      include: {
        ScannedPaper: {
          include: {
            Student: true,
            Assessment: true,
            ScanBatch: { include: { Assessment: true } },
          },
        },
      }
    });

    if (!result) throw new NotFoundException('Result not found');

    const score = finalScore ?? result.detected_score;
    const studentCode = finalStudentCode
      ?? result.ScannedPaper.Student?.student_code
      ?? result.detected_student_code;

    if (score === null || !studentCode) {
      throw new BadRequestException('Score and Student Code must be provided for approval');
    }

    const assessment = result.ScannedPaper.Assessment || result.ScannedPaper.ScanBatch.Assessment;
    if (score > assessment.max_score) {
      throw new BadRequestException(`Score cannot exceed maximum score of ${assessment.max_score}`);
    }

    const student = await this.prisma.student.findFirst({
      where: {
        OR: [
          { student_code: studentCode.trim() },
          { student_code: { equals: studentCode.trim(), mode: 'insensitive' } },
          { id: studentCode.trim() },
          { name: { equals: studentCode.trim(), mode: 'insensitive' } }
        ]
      }
    });
    if (!student) throw new NotFoundException(`Student '${studentCode}' not found in database roster`);
    if (this.normalizeClassName(student.class_name) !== this.normalizeClassName(assessment.class_name)) {
      throw new BadRequestException(
        `Student belongs to class ${student.class_name}, but this assessment is for ${assessment.class_name}`
      );
    }

    // Duplicate check: does the student already have a grade for this assessment?
    const existingGrade = await this.prisma.grade.findFirst({
      where: { student_id: student.id, assessment_id: assessment.id }
    });

    const percentage = (score / assessment.max_score) * 100;
    let grade;

    if (existingGrade) {
      // Override the existing grade
      grade = await this.prisma.grade.update({
        where: { id: existingGrade.id },
        data: {
          score: score,
          percentage: percentage,
          verified_by: userId,
          verified_at: new Date()
        }
      });
    } else {
      grade = await this.prisma.grade.create({
        data: {
          assessment_id: assessment.id,
          student_id: student.id,
          score: score,
          percentage: percentage,
          status: 'VERIFIED',
          verified_by: userId,
          verified_at: new Date()
        }
      });
    }

    await this.prisma.recognizedResult.update({
      where: { id: resultId },
      data: { status: 'APPROVED' }
    });
    
    await this.prisma.scannedPaper.update({
      where: { id: result.paper_id },
      data: { student_id: student.id }
    });

    await this.prisma.verificationLog.create({
      data: {
        grade_id: grade.id,
        old_score: result.detected_score,
        new_score: score,
        action: 'APPROVED',
        user_id: userId
      }
    });

    return grade;
  }

  async approveBatch(resultIds: string[], userId: string) {
    const results = [];
    for (const id of resultIds) {
      try {
        const grade = await this.approveResult(id, userId);
        results.push({ id, success: true, gradeId: grade.id });
      } catch (err: any) {
        results.push({ id, success: false, error: err.message });
      }
    }
    return {
      total: resultIds.length,
      approved: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      details: results
    };
  }

  async rejectResult(resultId: string) {
    return this.prisma.recognizedResult.update({
      where: { id: resultId },
      data: { status: 'REJECTED' }
    });
  }

  async rejectBatch(resultIds: string[]) {
    return this.prisma.recognizedResult.updateMany({
      where: { id: { in: resultIds } },
      data: { status: 'REJECTED' }
    });
  }

  async getPendingVerifications(className?: string, examType?: string, user?: any) {
    const where: any = {
      status: { in: ['PENDING', 'NEEDS_REVIEW', 'CONFIDENT'] }
    };
    const paperFilters: any[] = [];

    if (user && user.role !== 'ADMIN') {
      const allowedIds = await this.sharesService.getCollaboratorIds(user.userId);
      paperFilters.push({ ScanBatch: { created_by: { in: allowedIds } } });
    }

    const assessmentFilter: any = {};
    if (className && className !== 'ALL') assessmentFilter.class_name = className;
    if (examType && examType !== 'ALL') {
      assessmentFilter.name = { contains: examType, mode: 'insensitive' };
    }
    if (Object.keys(assessmentFilter).length > 0) {
      paperFilters.push({
        OR: [
          { Assessment: assessmentFilter },
          { Assessment: null, ScanBatch: { Assessment: assessmentFilter } },
        ],
      });
    }

    if (paperFilters.length === 1) where.ScannedPaper = paperFilters[0];
    if (paperFilters.length > 1) where.ScannedPaper = { AND: paperFilters };

    const results = await this.prisma.recognizedResult.findMany({
      where,
      include: {
        ScannedPaper: { 
          include: { 
            Student: true,
            Assessment: true,
            ScanBatch: { include: { Assessment: true } } 
          } 
        }
      },
      orderBy: { ScannedPaper: { created_at: 'desc' } }
    });

    // Compute dynamic validation warnings for each result
    return Promise.all(results.map(async (result) => {
      const warnings: string[] = [];
      const assessment = result.ScannedPaper.Assessment || result.ScannedPaper.ScanBatch.Assessment;
      const student = result.ScannedPaper.Student;

      // 1. Low Confidence
      if ((result.confidence || 0) < 0.8) warnings.push('LOW_CONFIDENCE');
      
      // 2. Score Range Validation
      if (result.detected_score !== null && result.detected_score > assessment.max_score) {
        warnings.push('EXCEEDS_MAX_SCORE');
      }

      if (!student) {
        // 3. Invalid ID
        warnings.push('INVALID_ID');
      } else {
        // 4. Wrong Class Detection
        if (this.normalizeClassName(student.class_name) !== this.normalizeClassName(assessment.class_name)) {
          warnings.push('WRONG_CLASS');
        }
        if (result.match_type !== 'EXACT_CODE' && result.match_type !== 'NORM_CODE') {
          warnings.push('ID_NOT_EXACT');
        }
        if (
          result.detected_student_name &&
          !this.namesMatchStudent(result.detected_student_name, student.name, student.khmer_name)
        ) {
          warnings.push('NAME_MISMATCH');
        }
        const detectedGender = result.detected_gender
          ? this.normalizeGender(result.detected_gender)
          : null;
        const rosterGender = student.gender ? this.normalizeGender(student.gender) : null;
        if (detectedGender && rosterGender && detectedGender !== rosterGender) {
          warnings.push('GENDER_MISMATCH');
        }

        // 5. Duplicate Detection (another paper by same student in same assessment)
        const duplicates = await this.prisma.scannedPaper.count({
          where: {
            student_id: student.id,
            OR: [
              { assessment_id: assessment.id },
              { assessment_id: null, ScanBatch: { assessment_id: assessment.id } },
            ],
            id: { not: result.ScannedPaper.id }
          }
        });
        if (duplicates > 0) warnings.push('DUPLICATE_PAPER');
        
        // Check if already graded
        const graded = await this.prisma.grade.count({
          where: { student_id: student.id, assessment_id: assessment.id }
        });
        if (graded > 0) warnings.push('ALREADY_GRADED');
      }

      return {
        ...result,
        warnings
      };
    }));
  }

  private normalizeName(value: string): string {
    return value.normalize('NFKC').toLowerCase()
      .replace(/[\s\-_.:,]/g, '')
      .replace(/\u{200B}|\u{200C}|\u{200D}/gu, '');
  }

  private normalizeClassName(value: string): string {
    return value.trim().toLowerCase().replace(/[\s_-]/g, '');
  }

  private namesMatchStudent(detectedName: string, name: string, khmerName: string | null): boolean {
    const detected = this.normalizeName(detectedName);
    return [name, khmerName]
      .filter((candidate): candidate is string => Boolean(candidate))
      .some(candidate => this.normalizeName(candidate) === detected);
  }

  private normalizeGender(value: string): string | null {
    const gender = value.trim().toLowerCase();
    if (['m', 'male', 'ប្រុស', 'ប'].includes(gender)) return 'M';
    if (['f', 'female', 'ស្រី', 'ស'].includes(gender)) return 'F';
    return null;
  }
}
