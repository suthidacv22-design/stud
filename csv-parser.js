/**
 * RFC-4180 compliant CSV parser and dataset normalizer for vocational timetable data.
 */
window.CSVParser = (function () {
  "use strict";

  function parseCSV(text) {
    if (!text) return [];
    // Strip UTF-8 BOM if present
    let src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < src.length && src[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field.trim());
          field = "";
        } else if (ch === "\r") {
          if (i + 1 < src.length && src[i + 1] === "\n") i++;
          row.push(field.trim());
          if (row.some((cell) => cell !== "")) rows.push(row);
          row = [];
          field = "";
        } else if (ch === "\n") {
          row.push(field.trim());
          if (row.some((cell) => cell !== "")) rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
    }

    if (rows.length === 0) return [];
    const headers = rows[0].map((h) => h.trim());
    const result = [];
    for (let r = 1; r < rows.length; r++) {
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = (rows[r][c] !== undefined ? rows[r][c] : "").trim();
      }
      result.push(obj);
    }
    return result;
  }

  function splitList(val) {
    if (!val) return [];
    return val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function normalizeDataset(csvMap) {
    const rawCourses = parseCSV(csvMap.courses);
    const rawCourseRooms = parseCSV(csvMap.courseRooms);
    const rawRooms = parseCSV(csvMap.rooms);
    const rawGroups = parseCSV(csvMap.studentGroups);
    const rawPlans = parseCSV(csvMap.studyPlans);
    const rawTeachers = parseCSV(csvMap.teachers);
    const rawTeacherCourses = parseCSV(csvMap.teacherCourses);

    const rooms = rawRooms.map((r) => ({
      id: r["รหัสห้อง"],
      name: r["ชื่อห้องหรือพื้นที่"],
      department: r["แผนกผู้ดูแล"],
      building: r["อาคารหรือพื้นที่"],
      type: r["ประเภทห้อง"],
      capacity: parseInt(r["ความจุ (คน)"], 10) || 40,
      equipment: r["อุปกรณ์และลักษณะห้อง"] || ""
    }));
    const roomById = Object.fromEntries(rooms.map((r) => [r.id, r]));

    const courses = rawCourses.map((c) => ({
      key: c["คีย์รายวิชา"],
      code: c["รหัสวิชาตามแผน"],
      name: c["รายวิชา"],
      category: c["หมวดวิชา"],
      theoryHours: parseInt(c["ทฤษฎี (ชม./สัปดาห์)"], 10) || 0,
      labHours: parseInt(c["ปฏิบัติ (ชม./สัปดาห์)"], 10) || 0,
      credits: parseInt(c["หน่วยกิต"], 10) || 0,
      sheets: splitList(c["แผ่นงานต้นทาง"]),
      legacyCode: c["รหัสวิชาเดิมในไฟล์ต้นทาง"] || ""
    }));
    const courseByKey = Object.fromEntries(courses.map((c) => [c.key, c]));

    const courseRooms = {};
    for (const cr of rawCourseRooms) {
      const key = cr["คีย์รายวิชา"];
      if (!courseRooms[key]) courseRooms[key] = [];
      if (cr["รหัสห้อง"] && !courseRooms[key].includes(cr["รหัสห้อง"])) {
        courseRooms[key].push(cr["รหัสห้อง"]);
      }
    }

    const teachers = rawTeachers.map((t) => ({
      id: t["รหัสครู"],
      name: t["ชื่อ–นามสกุลครู (สมมติ)"] || t["ชื่อ-นามสกุลครู"] || t["ชื่อครู"] || t["รหัสครู"],
      department: t["แผนกวิชา"],
      specialty: t["กลุ่มวิชาหลัก / วิชาเฉพาะ"] || "",
      eligibleCount: parseInt(t["จำนวนวิชาที่สอนได้"], 10) || 0
    }));
    const teacherById = Object.fromEntries(teachers.map((t) => [t.id, t]));

    // teacherCourses[courseKey] = array of { teacherId, sheets: Set }
    const teacherCourses = {};
    for (const tc of rawTeacherCourses) {
      const key = tc["คีย์รายวิชา"];
      const teacherId = tc["รหัสครู"];
      const sheets = splitList(tc["แผนที่สอนได้"]);
      if (!teacherCourses[key]) teacherCourses[key] = [];
      teacherCourses[key].push({
        teacherId,
        sheets
      });
    }

    const studentGroups = rawGroups.map((g) => {
      const major = g["สาขาวิชา"];
      const year = g["ชั้นปี ปวช."];
      const groupNo = g["กลุ่มที่"];
      const sheet = g["แผ่นงานแผนการเรียน"];
      return {
        id: g["รหัสกลุ่มเรียน"],
        major,
        year,
        groupNo,
        size: parseInt(g["จำนวนผู้เรียน (คน)"], 10) || 0,
        planSheet: sheet,
        activityRoomId: g["รหัสพื้นที่กิจกรรม"] || "",
        displayName: `${major} ปวช.${year} กลุ่ม ${groupNo} (${sheet})`
      };
    });
    const groupById = Object.fromEntries(studentGroups.map((g) => [g.id, g]));

    const studyPlans = rawPlans.map((p) => ({
      planSheet: p["แผ่นงานแผนการเรียน"],
      major: p["สาขาวิชา"],
      year: p["ชั้นปี ปวช."],
      semester: p["ภาคเรียน"],
      academicYear: p["ปีการศึกษา"],
      courseKey: p["คีย์รายวิชา"],
      courseCode: p["รหัสวิชาตามแผน"],
      courseName: p["รายวิชา"],
      category: p["หมวดวิชา"],
      theoryHours: parseInt(p["ทฤษฎี (ชม./สัปดาห์)"], 10) || 0,
      labHours: parseInt(p["ปฏิบัติ (ชม./สัปดาห์)"], 10) || 0,
      credits: parseInt(p["หน่วยกิต"], 10) || 0
    }));

    return {
      rooms,
      roomById,
      courses,
      courseByKey,
      courseRooms,
      teachers,
      teacherById,
      teacherCourses,
      studentGroups,
      groupById,
      studyPlans
    };
  }

  return {
    parseCSV,
    normalizeDataset
  };
})();
