import { MatchingService } from './matching.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

describe('MatchingService', () => {
  const students = [
    {
      id: 'student-a',
      student_code: '20240001',
      name: 'SOURN VISAL',
      khmer_name: null,
      class_name: '12A',
    },
    {
      id: 'student-b',
      student_code: '20240002',
      name: 'CHAN DARA',
      khmer_name: null,
      class_name: '12A',
    },
  ];

  const createService = (candidates = students) => {
    const prisma = {
      student: {
        findMany: vi.fn().mockResolvedValue(candidates),
      },
    } as unknown as PrismaService;

    return new MatchingService(prisma);
  };

  it('prefers the exact student code over a conflicting detected name', async () => {
    const service = createService();

    const result = await service.matchStudent('20240001', 'CHAN DARA');

    expect(result.studentId).toBe('student-a');
    expect(result.matchType).toBe('EXACT_CODE');
  });

  it('falls back to the exact student code when the detected name is unclear', async () => {
    const service = createService();

    const result = await service.matchStudent('20240001', 'UNCLEAR NAME');

    expect(result.studentId).toBe('student-a');
    expect(result.matchType).toBe('EXACT_CODE');
  });

  it('matches a complete numeric ID when the roster has a prefix', async () => {
    const service = createService([
      {
        id: 'student-a',
        student_code: '2024-028',
        name: 'SOURN VISAL',
        khmer_name: null,
        class_name: 'pgA',
      },
    ]);

    const result = await service.matchStudent('DIT2024028', 'UNCLEAR NAME');

    expect(result.studentId).toBe('student-a');
    expect(result.matchType).toBe('NORM_CODE');
  });

  it('does not match a student by a colliding numeric suffix', async () => {
    const service = createService([
      {
        id: 'student-g',
        student_code: 'g-028',
        name: 'OTHER STUDENT',
        khmer_name: null,
        class_name: 'g',
      },
    ]);

    const result = await service.matchStudent('DIT2024028', 'UNRELATED NAME');

    expect(result.studentId).toBeNull();
    expect(result.matchType).toBe('NONE');
  });
});
