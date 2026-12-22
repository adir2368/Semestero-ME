// Academic Skill Tree - Clean Mechanical Engineering Curriculum Template
// Technion - Israel Institute of Technology | Faculty of Mechanical Engineering

var SAMPLE_ME_DEGREE = (typeof window !== 'undefined' && window.SAMPLE_ME_DEGREE) || {
    // Semester 1
    "104041": {
        code: "104041",
        name: "חדו\"א 1מ1",
        credits: 5,
        semester: 1,
        prerequisites: [],
        status: "available",
        tasks: []
    },
    "104065": {
        code: "104065",
        name: "אלגברה ליניארית מ׳",
        credits: 5,
        semester: 1,
        prerequisites: [],
        status: "available",
        tasks: []
    },
    "125001": {
        code: "125001",
        name: "כימיה כללית",
        credits: 3,
        semester: 1,
        prerequisites: [],
        status: "available",
        tasks: []
    },
    "234128": {
        code: "234128",
        name: "מבוא למחשב - שפת פייתון",
        credits: 4,
        semester: 1,
        prerequisites: [],
        status: "available",
        tasks: []
    },
    // Semester 2
    "034061": {
        code: "034061",
        name: "מבוא לגרפיקה ותכנון הנדסי",
        credits: 3.5,
        semester: 2,
        prerequisites: [],
        status: "available",
        tasks: []
    },
    "034028": {
        code: "034028",
        name: "מכניקת מוצקים 1",
        credits: 4,
        semester: 2,
        prerequisites: ["104041","104065"],
        status: "locked",
        tasks: []
    },
    "104043": {
        code: "104043",
        name: "חדו\"א 2מ'",
        credits: 5,
        semester: 2,
        prerequisites: ["104041"],
        status: "locked",
        tasks: []
    },
    "114051": {
        code: "114051",
        name: "פיסיקה 1",
        credits: 2.5,
        semester: 2,
        prerequisites: [],
        status: "available",
        trackGroup: "physics_1",
        mutuallyExclusiveWith: ["114071"],
        tasks: []
    },
    "114071": {
        code: "114071",
        name: "פיסיקה 1מ'",
        credits: 3.5,
        semester: 2,
        prerequisites: [],
        status: "available",
        trackGroup: "physics_1",
        mutuallyExclusiveWith: ["114051"],
        tasks: []
    },
    "104131": {
        code: "104131",
        name: "משוואות דיפרנציאליות רגילות",
        credits: 2.5,
        semester: 2,
        prerequisites: ["104041","104065"],
        status: "locked",
        tasks: []
    },
    "314533": {
        code: "314533",
        name: "מבוא להנדסת חומרים מ'",
        credits: 3.5,
        semester: 2,
        prerequisites: ["125001"],
        status: "available",
        tasks: []
    },
    // Semester 3
    "034053": {
        code: "034053",
        name: "מכניקת מוצקים 2 מורחב",
        credits: 5,
        semester: 3,
        prerequisites: ["034028","104043","104065"],
        status: "locked",
        tasks: []
    },
    "114052": {
        code: "114052",
        name: "פיסיקה 2",
        credits: 3.5,
        semester: 3,
        prerequisites: ["114051","104041"],
        status: "locked",
        trackGroup: "physics_2",
        mutuallyExclusiveWith: ["114075"],
        tasks: []
    },
    "114075": {
        code: "114075",
        name: "פיסיקה 2ממ'",
        credits: 5.0,
        semester: 3,
        prerequisites: ["114071","104041"],
        status: "locked",
        trackGroup: "physics_2",
        mutuallyExclusiveWith: ["114052"],
        tasks: []
    },
    "034056": {
        code: "034056",
        name: "מבוא לחישוב מדעי והנדסי",
        credits: 4,
        semester: 3,
        prerequisites: ["234128","104131"],
        status: "locked",
        tasks: []
    },
    "034035": {
        code: "034035",
        name: "תרמודינמיקה 1",
        credits: 4,
        semester: 3,
        prerequisites: ["104043","104041"],
        status: "available",
        tasks: []
    },
    "104228": {
        code: "104228",
        name: "משוואות דיפרנציאליות חלקיות מ'",
        credits: 3,
        semester: 3,
        prerequisites: ["104043","104131"],
        status: "locked",
        tasks: []
    },
    // Semester 4
    "034030": {
        code: "034030",
        name: "תהליכי ייצור",
        credits: 3.5,
        semester: 4,
        prerequisites: ["034053","034061","314533"],
        status: "available",
        tasks: []
    },
    "034010": {
        code: "034010",
        name: "דינמיקה",
        credits: 5,
        semester: 4,
        prerequisites: ["034028","114051","104043","104131"],
        status: "locked",
        tasks: []
    },
    "034055": {
        code: "034055",
        name: "תורת הזרימה 1 מורחב",
        credits: 5,
        semester: 4,
        prerequisites: ["034035","104131","104228"],
        status: "locked",
        tasks: []
    },
    "034032": {
        code: "034032",
        name: "מערכות ליניאריות מ'",
        credits: 4,
        semester: 4,
        prerequisites: ["104131","104065"],
        status: "locked",
        tasks: []
    },
    "125013": {
        code: "125013",
        name: "מעבדה בכימיה",
        credits: 0.5,
        semester: 4,
        prerequisites: ["125001"],
        status: "available",
        tasks: []
    },
    // Semester 5
    "034041": {
        code: "034041",
        name: "מעבר חום",
        credits: 4,
        semester: 5,
        prerequisites: ["034035","034055"],
        status: "locked",
        tasks: []
    },
    "034040": {
        code: "034040",
        name: "מבוא לבקרה",
        credits: 3,
        semester: 5,
        prerequisites: ["034032"],
        status: "locked",
        tasks: []
    },
    "034054": {
        code: "034054",
        name: "תכן מכני 1 מ'",
        credits: 4,
        semester: 5,
        prerequisites: ["034053","034030","034061","314533"],
        status: "locked",
        tasks: []
    },
    "034058": {
        code: "034058",
        name: "הסתברות וסטטיסטיקה להנדסת מכונות",
        credits: 3,
        semester: 5,
        prerequisites: ["104043"],
        status: "available",
        tasks: []
    },
    "114032": {
        code: "114032",
        name: "מעבדה לפיזיקה 1ח'",
        credits: 1.0,
        semester: 5,
        prerequisites: ["114052"],
        status: "locked",
        tasks: []
    },
    "034051": {
        code: "034051",
        name: "דינמיקה ומכניקה של תנודות",
        credits: 3,
        semester: 5,
        prerequisites: ["034010","034032","034053","034056","104228"],
        status: "locked",
        tasks: []
    },
    // Semester 6
    "034060": {
        code: "034060",
        name: "מבוא למכטרוניקה והנע חשמלי",
        credits: 4,
        semester: 6,
        prerequisites: ["034032","114075","114052"],
        status: "locked",
        tasks: []
    },
    "034057": {
        code: "034057",
        name: "מעבדה מתקדמת בהנדסת מכונות",
        credits: 4,
        semester: 6,
        prerequisites: ["034010","034053","034041","034040","034051","034058","114032"],
        status: "available",
        tasks: []
    },
    "034371": {
        code: "034371",
        name: "פרויקט תכן לייצור",
        credits: 2.5,
        semester: 6,
        prerequisites: ["034054","034030","034053"],
        status: "locked",
        tasks: []
    },
    // Semester 7
    "034379": {
        code: "034379",
        name: "פרויקט גמר הנדסי 1",
        credits: 3,
        semester: 7,
        prerequisites: ["034371","034054","034060","034041","034040","034010"],
        status: "locked",
        tasks: []
    },
    "034382": {
        code: "034382",
        name: "מתודולוגיות פיתוח הנדסי 1",
        credits: 0.5,
        semester: 7,
        prerequisites: ["034054"],
        status: "available",
        tasks: []
    },
    // Semester 8
    "034380": {
        code: "034380",
        name: "פרויקט גמר הנדסי 2",
        credits: 3,
        semester: 8,
        prerequisites: ["034379"],
        status: "locked",
        tasks: []
    },
    "034383": {
        code: "034383",
        name: "מתודולוגיות פיתוח הנדסי 2",
        credits: 0.5,
        semester: 8,
        prerequisites: ["034382"],
        status: "locked",
        tasks: []
    }
};

function getCleanCurriculumState(startingSemester = 1, priorCompletedCourses = {}) {
    const courses = JSON.parse(JSON.stringify(SAMPLE_ME_DEGREE));
    const targetSem = Math.max(1, parseInt(startingSemester) || 1);
    let totalCredits = 0;
    let completedCount = 0;
    let totalWeightedPoints = 0;
    let totalGradedCredits = 0;
    
    // Courses up to targetSem are available, later semesters locked
    Object.values(courses).forEach(c => {
        const sem = c.semester || 1;
        const priorInfo = priorCompletedCourses[c.code];
        const isPriorCompleted = priorInfo && (priorInfo.completed === true || priorInfo === true);

        if (isPriorCompleted) {
            c.status = 'mastered';
            c.completed = true;
            // If Physics 2 completed prior to starting semester, set semester to 2
            if (['114052', '114075', '114078'].includes(c.code) && targetSem >= 2 && c.semester > 2) {
                c.semester = 2;
            }
            totalCredits += (c.credits || 0);
            completedCount++;
            
            const gradeVal = priorInfo && priorInfo.grade !== undefined && priorInfo.grade !== null && priorInfo.grade !== '' ? parseFloat(priorInfo.grade) : null;
            if (gradeVal !== null && !isNaN(gradeVal)) {
                c.grade = gradeVal;
                totalWeightedPoints += (gradeVal * (c.credits || 0));
                totalGradedCredits += (c.credits || 0);
            } else {
                c.grade = null;
            }

            if (c.tasks) {
                c.tasks.forEach(t => {
                    t.completed = true;
                    t.status = 'done';
                    if (t.type === 'exam' && c.grade !== null) {
                        t.grade = c.grade;
                    }
                });
            }
        } else {
            if (sem <= targetSem) {
                c.status = 'available';
            } else {
                c.status = 'locked';
            }
            c.grade = null;
            c.completed = false;
            if (c.tasks) {
                c.tasks.forEach(t => {
                    t.completed = false;
                    t.status = 'todo';
                });
            }
        }
    });

    // Physics track mutual exclusion resolution in clean state
    // Physics 1 track (114051 vs 114071 / 114077)
    if (courses["114051"] && (courses["114051"].status === 'mastered' || courses["114051"].status === 'active' || courses["114051"].status === 'available' || courses["114051"].grade > 0)) {
        if (courses["114071"]) courses["114071"].status = 'exempt';
        if (courses["114077"]) courses["114077"].status = 'exempt';
    } else if (courses["114071"] && courses["114071"].status === 'mastered') {
        if (courses["114051"]) courses["114051"].status = 'exempt';
        if (courses["114077"]) courses["114077"].status = 'exempt';
    } else if (courses["114077"] && courses["114077"].status === 'mastered') {
        if (courses["114051"]) courses["114051"].status = 'exempt';
        if (courses["114071"]) courses["114071"].status = 'exempt';
    }

    // Physics 2 track (114052 vs 114075 / 114078)
    if (courses["114052"] && (courses["114052"].status === 'mastered' || courses["114052"].status === 'active' || courses["114052"].status === 'available' || courses["114052"].grade > 0)) {
        if (courses["114075"]) courses["114075"].status = 'exempt';
        if (courses["114078"]) courses["114078"].status = 'exempt';
    } else if (courses["114075"] && courses["114075"].status === 'mastered') {
        if (courses["114052"]) courses["114052"].status = 'exempt';
        if (courses["114078"]) courses["114078"].status = 'exempt';
    } else if (courses["114078"] && courses["114078"].status === 'mastered') {
        if (courses["114052"]) courses["114052"].status = 'exempt';
        if (courses["114075"]) courses["114075"].status = 'exempt';
    }

    // If Atuda Tironut was completed, ensure it exists in courses
    if (priorCompletedCourses['00920001'] || priorCompletedCourses['920001']) {
        courses['00920001'] = {
            code: '00920001',
            altCode: '920001',
            name: 'טירונות עתודאים',
            credits: 2.0,
            semester: 1,
            status: 'mastered',
            completed: true,
            isBinaryPass: true,
            grade: 'עובר',
            prerequisites: []
        };
        totalCredits += 2.0;
        completedCount++;
    }

    const initialGpa = totalGradedCredits > 0 ? parseFloat((totalWeightedPoints / totalGradedCredits).toFixed(2)) : 0;

    return {
        characterClass: 'סטודנט להנדסת מכונות (הטכניון)',
        xp: completedCount * 150,
        level: Math.max(1, Math.floor(completedCount / 3) + 1),
        credits: totalCredits,
        completedCourses: completedCount,
        bossesSlain: completedCount,
        courses: courses,
        gpa: initialGpa,
        openTasks: 0,
        pastExamSchedule: [],
        hasLoadedSemesterBExcel: true,
        customCalendarEvents: [],
        hasLoadedGoogleCalendarAugust: false,
        pastExamsBank: {},
        semesterGuardMode: 'locked',
        currentActiveSemester: targetSem,
        isFinalsMode: false
    };
}

if (typeof window !== 'undefined') {
    window.SAMPLE_ME_DEGREE = SAMPLE_ME_DEGREE;
    window.getCleanCurriculumState = getCleanCurriculumState;
}
if (typeof module !== 'undefined') {
    module.exports = { SAMPLE_ME_DEGREE, getCleanCurriculumState };
}
