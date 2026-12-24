import { describe, expect, it } from 'vitest';
import { compareLectureNames, lecturesIn, planFolder, titleOfFile } from '../../src/shared/lectureOrder';

const sorted = (names: string[]) => [...names].sort(compareLectureNames);

describe('the order lectures are taught in', () => {
  it('goes by the numbers in the names, not by their letters', () => {
    expect(sorted(['Lecture 10.pdf', 'Lecture 2.pdf', 'Lecture 1.pdf'])).toEqual(['Lecture 1.pdf', 'Lecture 2.pdf', 'Lecture 10.pdf']);
  });

  it('puts 07a before 07b, both after 06 and before 08, whatever the course code before them', () => {
    expect(sorted(['CS101_08_svm.pptx', 'CS101_07b_knn.pptx', 'CS101_07a_BayesianC.pptx', 'CS101_06_trees.pptx'])).toEqual([
      'CS101_06_trees.pptx',
      'CS101_07a_BayesianC.pptx',
      'CS101_07b_knn.pptx',
      'CS101_08_svm.pptx',
    ]);
  });

  it('puts the files without a number after the others, by name', () => {
    expect(sorted(['syllabus.pdf', 'Week 2.pdf', 'Notes.md', 'Week 1.pdf'])).toEqual(['Week 1.pdf', 'Week 2.pdf', 'Notes.md', 'syllabus.pdf']);
  });

  it('reads a number with leading zeros or many digits as the number it is', () => {
    expect(sorted(['L010.pdf', 'L9.pdf', 'L0011.pdf'])).toEqual(['L9.pdf', 'L010.pdf', 'L0011.pdf']);
    expect(sorted(['20241105 notes.pdf', '20240930 notes.pdf'])).toEqual(['20240930 notes.pdf', '20241105 notes.pdf']);
  });

  it('takes the numbers one after another: week 1 lecture 2 comes before week 2 lecture 1', () => {
    expect(sorted(['Week 2 Lecture 1.pdf', 'Week 1 Lecture 2.pdf', 'Week 1 Lecture 1.pdf'])).toEqual(['Week 1 Lecture 1.pdf', 'Week 1 Lecture 2.pdf', 'Week 2 Lecture 1.pdf']);
  });

  it('reads the numbers of Chinese names too: 第二讲 before 第十讲, 三、 before 十一、', () => {
    expect(sorted(['第十讲 支持向量机.pdf', '第二讲 线性回归.pdf', '第一讲 绪论.pdf', '第十二讲 总结.pdf'])).toEqual(['第一讲 绪论.pdf', '第二讲 线性回归.pdf', '第十讲 支持向量机.pdf', '第十二讲 总结.pdf']);
    expect(sorted(['十一、复习.md', '三、梯度下降.md', '二十、考试.md', '一百零五、附录.md'])).toEqual(['三、梯度下降.md', '十一、复习.md', '二十、考试.md', '一百零五、附录.md']);
    expect(sorted(['第三周 第2讲.pdf', '第二周 第3讲.pdf', '四讲合集.pdf'])).toEqual(['第二周 第3讲.pdf', '第三周 第2讲.pdf', '四讲合集.pdf']);
    // a word with 一 in it is not a number
    expect(sorted(['统一建模.pdf', '第一讲.pdf', '一致性.pdf'])).toEqual(['第一讲.pdf', '一致性.pdf', '统一建模.pdf']);
  });

  it('does not count the number of a file type (an .mp4 is not lecture 4)', () => {
    expect(sorted(['b.mp4', 'a.pdf'])).toEqual(['a.pdf', 'b.mp4']);
  });
});

describe('what of a dropped folder is imported', () => {
  it('a document per lecture file, in the order they are taught; the folder keeps its name', () => {
    const { folder, skipped } = planFolder('CS101', ['CS101_10_dim.pptx', 'CS101_02_lr.pptx', 'CS101_01_intro.pptx']);
    expect(folder.name).toBe('CS101');
    expect(folder.files.map((f) => f.title)).toEqual(['CS101_01_intro', 'CS101_02_lr', 'CS101_10_dim']);
    expect(folder.files[0]).toEqual({ path: 'CS101_01_intro.pptx', name: 'CS101_01_intro.pptx', title: 'CS101_01_intro' });
    expect(skipped).toEqual([]);
  });

  it('leaves out the files it cannot import, and says which they were', () => {
    const { folder, skipped } = planFolder('Course', ['Lecture 1.pdf', 'marks.xlsx', 'recording 1.mp4', 'Lecture 2.docx', 'readme.markdown']);
    expect(folder.files.map((f) => f.name)).toEqual(['Lecture 1.pdf', 'Lecture 2.docx', 'readme.markdown']);
    expect(skipped).toEqual(['recording 1.mp4', 'marks.xlsx']);
  });

  it('says nothing of what the system and open Office files leave beside them', () => {
    const { folder, skipped } = planFolder('Course', ['.DS_Store', '~$Lecture 1.pptx', 'Lecture 1.pptx', '._Lecture 1.pptx', '__MACOSX/._x.pdf', '.git/HEAD', 'Thumbs.db']);
    expect(folder.files.map((f) => f.name)).toEqual(['Lecture 1.pptx']);
    expect(folder.folders).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it('a folder inside becomes a folder inside, after the files beside it; one with nothing to import is left out', () => {
    const { folder, skipped } = planFolder('Course', [
      'Tutorials/Tutorial 2.pdf',
      'Lecture 1.pdf',
      'Tutorials/Tutorial 1.pdf',
      'Admin/timetable.xlsx',
      'Labs/Lab 1/sheet.pdf',
    ]);
    expect(folder.files.map((f) => f.name)).toEqual(['Lecture 1.pdf']);
    expect(folder.folders.map((f) => f.name)).toEqual(['Labs', 'Tutorials']);
    expect(folder.folders[0].folders[0]).toEqual({ name: 'Lab 1', files: [{ path: 'Labs/Lab 1/sheet.pdf', name: 'sheet.pdf', title: 'sheet' }], folders: [] });
    expect(folder.folders[1].files.map((f) => f.path)).toEqual(['Tutorials/Tutorial 1.pdf', 'Tutorials/Tutorial 2.pdf']);
    expect(skipped).toEqual(['Admin/timetable.xlsx']);
  });

  it('imports the lectures in the order the sidebar shows them', () => {
    const { folder } = planFolder('Course', ['Tutorials/Tutorial 1.pdf', 'Lecture 2.pdf', 'Lecture 1.pdf']);
    expect(lecturesIn(folder).map((f) => f.path)).toEqual(['Lecture 1.pdf', 'Lecture 2.pdf', 'Tutorials/Tutorial 1.pdf']);
  });
});

describe('the name of a lecture', () => {
  it('is its file name without the type', () => {
    expect(titleOfFile('CS101_07a_BayesianC.pptx')).toBe('CS101_07a_BayesianC');
    expect(titleOfFile('Lecture 1.final.pdf')).toBe('Lecture 1.final');
    expect(titleOfFile('notes')).toBe('notes');
  });
});
