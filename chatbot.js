
window.TimetableChatbot = (function () {
  "use strict";

  const DAY_MATCHERS = [
    { day: 0, tokens: ["จันทร์", "วันจ", "จ.", "monday", "mon"] },
    { day: 1, tokens: ["อังคาร", "วันอ", "อ.", "tuesday", "tue"] },
    { day: 2, tokens: ["พุธ", "วันพ", "พ.", "wednesday", "wed"] },
    { day: 3, tokens: ["พฤหัส", "พฤหัสบดี", "พฤ.", "thursday", "thu"] },
    { day: 4, tokens: ["ศุกร์", "วันศ", "ศ.", "friday", "fri"] }
  ];

  const QUICK_PROMPTS = [
    "สวัสดี ช่วยอะไรได้บ้าง",
    "สรุปภาพรวมตารางสอน",
    "ภาระงานสอนครูรายแผนก",
    "ตรวจเช็กกิจกรรมวันพุธ",
    "หาห้องว่างวันจันทร์ เช้า",
    "กลุ่ม 692010101 เรียนอะไรบ้าง",
    "จัดตารางใหม่"
  ];

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function norm(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/\s+/g, "")
      .trim();
  }

  function detectDay(q) {
    const lower = q.toLowerCase();
    for (const d of DAY_MATCHERS) {
      if (d.tokens.some((t) => lower.includes(t))) return d.day;
    }
    return null;
  }

  function detectSession(q) {
    if (q.includes("เช้า") || q.includes("08:00") || q.includes("8.00")) return "morning";
    if (q.includes("บ่าย") || q.includes("13:00") || q.includes("14:00")) return "afternoon";
    return null;
  }

  function formatBlockLine(b, ctx, includeGroup = true, includeTeacher = true, includeRoom = true) {
    const dayLabel = ctx.solution.days[b.day]?.label || "";
    const t1 = ctx.solution.slots[b.startSlot]?.time.split("-")[0] || "";
    const t2 = ctx.solution.slots[b.startSlot + b.duration - 1]?.time.split("-")[1] || "";
    const parts = [`<strong>วัน${esc(dayLabel)} ${t1}–${t2}</strong> (${b.duration} ชม.)`];
    parts.push(`${esc(b.courseCode)} ${esc(b.courseName)}`);
    if (includeGroup) {
      const grp = ctx.dataset.groupById[b.groupId];
      parts.push(`กลุ่ม ${esc(grp ? `${grp.planSheet} (${grp.id})` : b.groupId)}`);
    }
    if (includeTeacher) {
      const t = ctx.dataset.teacherById[b.teacherId];
      parts.push(`ครู${esc(t ? t.name : b.teacherId)}`);
    }
    if (includeRoom) {
      parts.push(`ห้อง ${esc(b.roomId)}`);
    }
    return parts.join(" • ");
  }

  function findMatchingGroup(q, dataset) {
    const nq = norm(q);
    for (const g of dataset.studentGroups) {
      if (nq.includes(norm(g.id)) || nq.includes(norm(g.planSheet))) return g;
    }
    // Match by major + year
    for (const g of dataset.studentGroups) {
      if (nq.includes(norm(g.major)) && nq.includes(`ปวช.${g.year}`) && (nq.includes(`กลุ่ม${g.groupNo}`) || g.groupNo === "1")) {
        return g;
      }
    }
    return null;
  }

  function findMatchingTeacher(q, dataset) {
    const nq = norm(q);
    for (const t of dataset.teachers) {
      const parts = t.name.split(/\s+/).filter(Boolean);
      if (nq.includes(norm(t.id)) || nq.includes(norm(t.name))) return t;
      if (parts.some((p) => p.length >= 3 && nq.includes(norm(p)))) return t;
    }
    return null;
  }

  function findMatchingRoom(q, dataset) {
    const nq = norm(q);
    for (const r of dataset.rooms) {
      if (nq.includes(norm(r.id)) || nq.includes(norm(r.name))) return r;
    }
    return null;
  }

  function findMatchingDept(q, dataset) {
    const nq = norm(q);
    const depts = [...new Set(dataset.teachers.map((t) => t.department))];
    for (const d of depts) {
      if (nq.includes(norm(d))) return d;
    }
    return null;
  }

  function findMatchingCourse(q, dataset) {
    const nq = norm(q);
    for (const c of dataset.courses) {
      if (nq.includes(norm(c.code)) || nq.includes(norm(c.key)) || (c.name.length >= 4 && nq.includes(norm(c.name)))) {
        return c;
      }
    }
    return null;
  }

  /**
   * Local deterministic intent & schedule query engine.
   */
  function answerLocally(question, ctx, actions) {
    const q = question.trim();
    const { dataset, solution } = ctx;
    if (!solution || !solution.success) {
      return {
        html: "ขณะนี้ยังไม่มีข้อมูลตารางสอนที่จัดสำเร็จ กรุณาตรวจสอบไฟล์ CSV ในแท็บข้อมูลนำเข้าครับ"
      };
    }

    // 1. Action: Re-run solver
    if (q.includes("จัดตารางใหม่") || q.includes("รันใหม่") || q.includes("คำนวณใหม่")) {
      actions.reSolve();
      const a = ctx.getSolution().audit;
      return {
        html: `⚡ จัดตารางสอนอัตโนมัติใหม่เรียบร้อยครับ!<br>• ครบทุกวิชา: <b>${a.completeEnrollments}/${a.totalEnrollments} วิชา</b> (${a.scheduledHoursTotal} ชม.)<br>• จุดทับซ้อน: <b>${a.zeroOverlaps ? "0 จุด" : "พบปัญหา"}</b><br>• เปลี่ยนตึกเรียนรวม: <b>${a.priority5.totalTransitions} ครั้ง</b> • คาบว่างรวม: <b>${a.priority6.totalIdleGaps} คาบ</b>`
      };
    }

    // 2. Action: Change school name for PDF
    const schoolMatch = q.match(/เปลี่ยนชื่อ(?:วิทยาลัย|โรงเรียน|สถานศึกษา)(?:เป็น)?\s*[:=]?\s*(.+)/);
    if (schoolMatch && schoolMatch[1]) {
      const newName = schoolMatch[1].trim();
      actions.setSchoolName(newName);
      return {
        html: `✅ อัปเดตชื่อสถานศึกษาบนหัวกระดาษ PDF เป็น <b>"${esc(newName)}"</b> เรียบร้อยแล้วครับ`,
        actionButton: { label: "ดูตัวอย่าง PDF", onClick: () => actions.goToTab("pdf") }
      };
    }

    // 3. Action: Open PDF tab
    if ((q.includes("ส่งออก") || q.includes("พิมพ์") || q.includes("เปิด")) && q.includes("pdf")) {
      return {
        html: "สามารถกดปุ่มด้านล่างเพื่อไปยังศูนย์ส่งออก PDF (1 หน้ากระดาษ A4 แนวนอน/ตาราง) ได้เลยครับ",
        actionButton: { label: "📄 ไปหน้าส่งออก PDF", onClick: () => actions.goToTab("pdf") }
      };
    }

    // 4. Activity check
    if (q.includes("กิจกรรม")) {
      const actBlocks = solution.blocks.filter((b) => b.isActivity);
      const list = actBlocks
        .map((b) => `<li>${formatBlockLine(b, ctx, true, true, true)}</li>`)
        .join("");
      return {
        html: `📌 <b>กิจกรรมเสริมหลักสูตร (${actBlocks.length} กลุ่ม)</b> — จัดลงวันพุธ 14:00–16:00 น. ทั้งหมด:<ul class="cb-list">${list}</ul>`
      };
    }

    // 5. Summary / Audit / Overlaps
    if (
      q.includes("สรุป") ||
      q.includes("ภาพรวม") ||
      q.includes("ทับซ้อน") ||
      q.includes("ครบทุกวิชา") ||
      q.includes("ตรวจสอบ")
    ) {
      const a = solution.audit;
      return {
        html: `📊 <b>สรุปผลการจัดตารางสอนปัจจุบัน:</b>
          <ul class="cb-list">
            <li>ความครบถ้วนแผนการเรียน: <b>${a.completeEnrollments}/${a.totalEnrollments} วิชา (${a.scheduledHoursTotal} ชม. = 100%)</b></li>
            <li>การทับซ้อน (กลุ่ม/ครู/ห้อง): <b>${a.groupOverlaps} / ${a.teacherOverlaps} / ${a.roomOverlaps}</b></li>
            <li>กิจกรรมเสริมหลักสูตร (พุธ 14:00–16:00): <b>${a.priority1.passedCount}/${a.priority1.total} กลุ่ม</b></li>
            <li>วิชาปฏิบัติต่อเนื่อง 3–4 ชม.: <b>${a.priority4.validBlocks}/${a.priority4.totalBlocks} บล็อก</b></li>
            <li>เปลี่ยนตึกเรียนรวม: <b>${a.priority5.totalTransitions} ครั้ง</b> (เฉลี่ย ${a.priority5.avgPerGroup}/กลุ่ม)</li>
            <li>คาบว่างคั่นกลางรวม: <b>${a.priority6.totalIdleGaps} คาบ</b> (เฉลี่ย ${a.priority6.avgPerGroup}/กลุ่ม)</li>
          </ul>`,
        actionButton: { label: "ไปหน้าภาพรวม", onClick: () => actions.goToTab("dashboard") }
      };
    }

    // 6. Teacher workload / Department balance
    if (q.includes("ภาระงาน") || q.includes("ชั่วโมงสอน") || q.includes("เกลี่ย")) {
      const deptFilter = findMatchingDept(q, dataset);
      const depts = deptFilter
        ? solution.audit.priority3.departments.filter((d) => d.name === deptFilter)
        : solution.audit.priority3.departments;
      const html = depts
        .map((d) => {
          const items = d.teachers.map((t) => `${esc(t.name)} (${t.hours} ชม.)`).join(", ");
          return `<li><b>แผนก${esc(d.name)}</b> [ต่างกัน ${d.spread} ชม., เฉลี่ย ${d.avgHours}]: ${items}</li>`;
        })
        .join("");
      return {
        html: `👩‍🏫 <b>สรุปภาระงานสอนครูรายแผนก:</b><ul class="cb-list">${html}</ul>`
      };
    }

    // 7. Find free rooms or free teachers on a given day/session
    if (q.includes("ว่าง")) {
      const day = detectDay(q);
      const session = detectSession(q);
      if (q.includes("ครู")) {
        const busyTeachers = new Set(
          solution.blocks
            .filter((b) => {
              if (day !== null && b.day !== day) return false;
              if (session === "morning" && b.startSlot > 3) return false;
              if (session === "afternoon" && b.startSlot + b.duration - 1 < 4) return false;
              return true;
            })
            .map((b) => b.teacherId)
        );
        const freeT = dataset.teachers.filter((t) => !busyTeachers.has(t.id));
        const dayTxt = day !== null ? `วัน${solution.days[day].label}` : "ช่วงที่เลือก";
        const sesTxt = session === "morning" ? " (เช้า)" : session === "afternoon" ? " (บ่าย)" : "";
        return {
          html: `👩‍🏫 <b>ครูที่ไม่มีคาบสอนในช่วง${dayTxt}${sesTxt} (${freeT.length} ท่าน):</b><br>${freeT.map((t) => `${esc(t.name)} (${esc(t.department)})`).join(", ") || "ไม่มีครูว่างในช่วงนี้"}`
        };
      } else {
        const checkDay = day !== null ? day : 0;
        const slotRange =
          session === "morning"
            ? [0, 1, 2, 3]
            : session === "afternoon"
            ? [4, 5, 6, 7]
            : solution.slots.map((s) => s.id);

        const freeRooms = dataset.rooms.filter((r) => {
          const used = solution.blocks.some(
            (b) =>
              b.roomId === r.id &&
              b.day === checkDay &&
              slotRange.some((s) => s >= b.startSlot && s < b.startSlot + b.duration)
          );
          return !used;
        });
        const dayTxt = solution.days[checkDay].label;
        const sesTxt = session === "morning" ? " ช่วงเช้า (08:00–12:00)" : session === "afternoon" ? " ช่วงบ่าย (13:00–17:00)" : " ตลอดทั้งวัน";
        return {
          html: `🏫 <b>ห้องที่ว่างตลอดวัน${dayTxt}${sesTxt} (${freeRooms.length} ห้อง):</b><ul class="cb-list">${freeRooms
            .map((r) => `<li><b>${esc(r.id)}</b> — ${esc(r.name)} (${esc(r.building)}, จุ ${r.capacity} คน)</li>`)
            .join("") || "<li>ไม่มีห้องว่างตลอดช่วงนี้</li>"}</ul>`
        };
      }
    }

    // 8. Specific Student Group
    const group = findMatchingGroup(q, dataset);
    if (group) {
      const day = detectDay(q);
      let blocks = solution.blocks.filter((b) => b.groupId === group.id);
      if (day !== null) blocks = blocks.filter((b) => b.day === day);
      blocks.sort((a, b) => a.day - b.day || a.startSlot - b.startSlot);
      const totalHrs = blocks.reduce((a, b) => a + b.duration, 0);
      return {
        html: `🎓 <b>ตารางกลุ่ม ${esc(group.displayName)} [${esc(group.id)}]</b> (${blocks.length} ช่วง / ${totalHrs} ชม.):<ul class="cb-list">${blocks
          .map((b) => `<li>${formatBlockLine(b, ctx, false, true, true)}</li>`)
          .join("") || "<li>ไม่มีคาบเรียนในวันที่เลือก</li>"}</ul>`,
        actionButton: {
          label: `เปิดตารางกลุ่ม ${group.planSheet}`,
          onClick: () => actions.openGroup(group.id)
        }
      };
    }

    // 9. Specific Teacher
    const teacher = findMatchingTeacher(q, dataset);
    if (teacher) {
      const day = detectDay(q);
      let blocks = solution.blocks.filter((b) => b.teacherId === teacher.id);
      if (day !== null) blocks = blocks.filter((b) => b.day === day);
      blocks.sort((a, b) => a.day - b.day || a.startSlot - b.startSlot);
      const totalHrs = blocks.reduce((a, b) => a + b.duration, 0);
      return {
        html: `👩‍🏫 <b>ตารางสอนครู${esc(teacher.name)}</b> (แผนก${esc(teacher.department)} • ${totalHrs} ชม.):<ul class="cb-list">${blocks
          .map((b) => `<li>${formatBlockLine(b, ctx, true, false, true)}</li>`)
          .join("") || "<li>ไม่มีคาบสอน</li>"}</ul>`,
        actionButton: {
          label: `เปิดตารางครู${teacher.name}`,
          onClick: () => actions.openTeacher(teacher.id)
        }
      };
    }

    // 10. Specific Room
    const room = findMatchingRoom(q, dataset);
    if (room) {
      const day = detectDay(q);
      let blocks = solution.blocks.filter((b) => b.roomId === room.id);
      if (day !== null) blocks = blocks.filter((b) => b.day === day);
      blocks.sort((a, b) => a.day - b.day || a.startSlot - b.startSlot);
      const totalHrs = blocks.reduce((a, b) => a + b.duration, 0);
      return {
        html: `🏫 <b>การใช้ห้อง ${esc(room.id)} — ${esc(room.name)}</b> (ดูแลโดยแผนก${esc(room.department)} • ${totalHrs} ชม.):<ul class="cb-list">${blocks
          .map((b) => `<li>${formatBlockLine(b, ctx, true, true, false)}</li>`)
          .join("") || "<li>ห้องนี้ยังไม่มีการใช้งาน</li>"}</ul>`,
        actionButton: {
          label: `เปิดตารางห้อง ${room.id}`,
          onClick: () => actions.openRoom(room.id)
        }
      };
    }

    // 11. Specific Course
    const course = findMatchingCourse(q, dataset);
    if (course) {
      const blocks = solution.blocks
        .filter((b) => b.courseKey === course.key)
        .sort((a, b) => a.day - b.day || a.startSlot - b.startSlot);
      return {
        html: `📘 <b>รายวิชา ${esc(course.code)} ${esc(course.name)}</b> (จัดลง ${blocks.length} ช่วง):<ul class="cb-list">${blocks
          .map((b) => `<li>${formatBlockLine(b, ctx, true, true, true)}</li>`)
          .join("")}</ul>`
      };
    }

    // 12. Help / Fallback
    if (/^(สวัสดี|หวัดดี|hello|hi|hey)(\s|ครับ|ค่ะ|ครับผม|คะ|นะคะ|.)*$/.test(q)) {
      return {
        html: "สวัสดีครับ! วันนี้ต้องการให้ช่วยเรื่องตารางสอน เรื่องทั่วไป หรือทั้งสองอย่างก็ได้ครับ"
      };
    }
    if (q.includes("ชื่ออะไร") || q.includes("คุณคือใคร") || q.includes("who are you")) {
      return {
        html: "ผมเป็นผู้ช่วย AI ของระบบจัดตารางสอน สามารถคุยทักทาย ช่วยค้นหาและสรุปข้อมูลตารางสอน และตอบคำถามทั่วไปเบื้องต้นได้ครับ สำหรับคำตอบทั่วไปที่ซับซ้อนขึ้นสามารถเปิดโหมด Gemini ได้จากปุ่ม ⚙️"
      };
    }
    if (
      q.includes("ช่วยอะไรได้บ้าง") ||
      q.includes("มีฟังก์ชัน") ||
      q.includes("ทำอะไรได้บ้าง") ||
      q.includes("คำสั่ง")
    ) {
      return {
        html: `ผมช่วยได้หลายอย่างครับ:
          <ul class="cb-list">
            <li>สรุปภาพรวมและตรวจสอบความทับซ้อนของตารางสอน</li>
            <li>ค้นหาตารางกลุ่มเรียน ครูผู้สอน หรือห้องเรียน</li>
            <li>ค้นหาห้องว่างหรือครูว่างตามวันและช่วงเวลา</li>
            <li>จัดตารางสอนใหม่ เปลี่ยนชื่อสถานศึกษา หรือเปิดหน้าส่งออก PDF</li>
            <li>สนทนาทั่วไปเบื้องต้น โดยกด ⚙️ เพื่อเปิดโหมด Gemini สำหรับคำตอบ AI เต็มรูปแบบ</li>
          </ul>`
      };
    }
    if (/ขอบคุณ|thank/.test(q)) {
      return {
        html: "ยินดีครับ 😊 มีอะไรให้ช่วยเพิ่มได้ตลอดครับ"
      };
    }
    if (
      q.includes("ช่วย") ||
      q.includes("อธิบาย") ||
      q.includes("เขียน") ||
      q.includes("แปล") ||
      q.includes("แนะนำ") ||
      q.includes("ทำอย่างไร") ||
      q.includes("why") ||
      q.includes("how") ||
      q.includes("what")
    ) {
      return {
        html: `ขอชี้แนะคร่าวๆ ได้ดังนี้ครับ ลองบอกหัวข้อหรือรายละเอียดเพิ่มเติมเพื่อให้ตอบตรงประเด็นได้มากขึ้น
          <ul class="cb-list">
            <li>งานตารางสอน: ตั้งคำถามว่า “หาห้องว่างวันจันทร์ เช้า” หรือ “สรุปภาพรวมตารางสอน”</li>
            <li>สนทนาทั่วไปหรือการอธิบายซับซ้อน: กด <b>⚙️</b> แล้วใส่ Gemini API Key</li>
            <li>คีย์จะถูกเก็บในเครื่องนี้และใช้รักษาบริบทการสนทนาได้</li>
          </ul>`
      };
    }
    return {
      html: `ตอนนี้ยังไม่มีคำตอบอัตโนมัติสำหรับคำถามนี้ในโหมดออฟไลน์ครับ ลองระบุหัวข้อให้ชัดขึ้น หรือใช้ Gemini สำหรับคำถามทั่วไปได้ที่ปุ่ม ⚙️
        <ul class="cb-list">
          <li>"สรุปภาพรวมตารางสอน" หรือ "ภาระงานสอนครูรายแผนก"</li>
          <li>"กลุ่ม 692010101 เรียนอะไรบ้าง" หรือ "ชย.2 วันอังคาร"</li>
          <li>"ครูวรเชษฐ์ สอนอะไรบ้าง" หรือ "ห้อง AUT-01 ใช้วันไหน"</li>
          <li>"หาห้องว่างวันจันทร์ เช้า" หรือ "ตรวจเช็กกิจกรรมวันพุธ"</li>
          <li>"จัดตารางใหม่" หรือ "เปลี่ยนชื่อวิทยาลัยเป็น วิทยาลัยเทคนิคเชียงใหม่"</li>
        </ul>`
    };
  }

  /**
   * Optional Gemini API call when the user saves their own API key in chat settings.
   */
  async function answerWithGemini(question, apiKey, ctx, history) {
    const solution = ctx.solution || {};
    const dataset = ctx.dataset || {};
    const teachers = dataset.teachers || [];
    const rooms = dataset.rooms || [];
    const groups = dataset.studentGroups || [];
    const teacherById = dataset.teacherById || {};
    const slots = solution.slots || [];
    const days = solution.days || [];
    const blocks = solution.blocks || [];
    const summaryContext = {
      audit: solution.audit || null,
      groups: groups.map((g) => ({ id: g.id, name: g.displayName })),
      teachers: teachers.map((t) => ({ id: t.id, name: t.name, dept: t.department })),
      rooms: rooms.map((r) => ({ id: r.id, name: r.name, dept: r.department, building: r.building })),
      schedule: blocks.map((b) => ({
        day: days[b.day]?.label,
        time: `${slots[b.startSlot]?.time.split("-")[0]}-${slots[b.startSlot + b.duration - 1]?.time.split("-")[1]}`,
        hours: b.duration,
        group: b.groupId,
        course: `${b.courseCode} ${b.courseName}`,
        teacher: teacherById[b.teacherId]?.name || b.teacherId,
        room: b.roomId
      }))
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(Gemini Project 2)}`;
    const contents = (history || []).slice(-12).map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: m.text }]
    }));
    contents.push({
      role: "user",
      parts: [{ text: question }]
    });

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: `คุณคือผู้ช่วย AI ที่เป็นมิตร ใช้ภาษาไทยเป็นหลัก สามารถสนทนาเรื่องทั่วไป อธิบาย แนะนำ แก้ปัญหา และช่วยงานได้อย่างธรรมชาติ
คุณเป็นผู้ช่วยภายในระบบจัดตารางสอนอาชีวศึกษา จึงสามารถอ้างอิงข้อมูลระบบด้านล่างเมื่อคำถามเกี่ยวข้องกับตารางสอนได้
หากคำถามเป็นเรื่องทั่วไป ให้ตอบตามความรู้ทั่วไปและไม่บังคับใช้ข้อมูลตาราง
หากคำถามเรื่องตารางสอน ให้ตรวจสอบข้อมูลจริงด้านล่างก่อนตอบ ห้ามแต่งข้อเท็จจริงที่ไม่มีในข้อมูล
ตอบกระชับ อ่านง่าย และรักษาบริบทการสนทนาเดิม

ข้อมูลตารางสอนปัจจุบัน:
${JSON.stringify(summaryContext)}`
          }]
        },
        contents
      })
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Empty response");
    return text;
  }

  function formatAiText(text) {
    return esc(text)
      .replace(/\r\n/g, "\n")
      .replace(/\n/g, "<br>")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  function mount(getContext, actions) {
    const root = document.getElementById("chatbot-widget");
    if (!root) return;

    const savedKey = localStorage.getItem("tt_gemini_api_key") || "";
    const conversationHistory = [];

    root.innerHTML = `
      <button class="cb-fab" id="cb-toggle" title="ผู้ช่วยตารางสอน">
        💬 <span>ผู้ช่วยตารางสอน</span>
      </button>
      <div class="cb-drawer" id="cb-drawer" aria-hidden="true">
        <div class="cb-header">
          <div>
            <div class="cb-title">🤖 ผู้ช่วยตารางสอนอัตโนมัติ</div>
            <div class="cb-sub" id="cb-mode-label">${savedKey ? "โหมด AI (Gemini) + ข้อมูลสด" : "โหมดออฟไลน์อัจฉริยะ (ข้อมูลสด 100%)"}</div>
          </div>
          <div class="cb-header-actions">
            <button class="cb-icon-btn" id="cb-clear-btn" title="เริ่มบทสนทนาใหม่">↻</button>
            <button class="cb-icon-btn" id="cb-settings-btn" title="ตั้งค่า Gemini API Key">⚙️</button>
            <button class="cb-icon-btn" id="cb-close-btn" title="ปิดหน้าต่างแชท">✕</button>
          </div>
        </div>

        <div class="cb-settings" id="cb-settings-panel" style="display:none;">
          <label for="cb-api-key">Gemini API Key (สำหรับสนทนาทั่วไปและความจำต่อเนื่อง — เว้นว่างเพื่อใช้โหมดออฟไลน์):</label>
          <div class="cb-settings-row">
            <input type="password" id="cb-api-key" class="input" placeholder="AIza..." value="${esc(savedKey)}" />
            <button class="btn btn-primary btn-sm" id="cb-save-key">บันทึก</button>
          </div>
        </div>

        <div class="cb-messages" id="cb-messages">
          <div class="cb-msg cb-msg-bot">
            <div class="cb-bubble">
              สวัสดีครับ! ผมคุยเรื่องทั่วไป ตอบคำถาม อธิบาย หรือช่วยวิเคราะห์ข้อมูลตารางสอนได้ บอกสิ่งที่ต้องการได้เลยครับ 👇
            </div>
          </div>
        </div>

        <div class="cb-quick-chips" id="cb-chips">
          ${QUICK_PROMPTS.map((p) => `<button class="cb-chip" data-prompt="${esc(p)}">${esc(p)}</button>`).join("")}
        </div>

        <form class="cb-input-bar" id="cb-form">
          <input type="text" id="cb-input" class="input" placeholder="พิมพ์คำถาม เช่น กลุ่ม ชย.1, ห้องว่างวันจันทร์ เช้า..." autocomplete="off" />
          <button type="submit" class="btn btn-primary btn-sm">ส่ง</button>
        </form>
      </div>
    `;

    const drawer = document.getElementById("cb-drawer");
    const toggleBtn = document.getElementById("cb-toggle");
    const closeBtn = document.getElementById("cb-close-btn");
    const clearBtn = document.getElementById("cb-clear-btn");
    const settingsBtn = document.getElementById("cb-settings-btn");
    const settingsPanel = document.getElementById("cb-settings-panel");
    const messagesEl = document.getElementById("cb-messages");
    const formEl = document.getElementById("cb-form");
    const inputEl = document.getElementById("cb-input");

    function toggleDrawer(open) {
      const next = open !== undefined ? open : !drawer.classList.contains("open");
      drawer.classList.toggle("open", next);
      drawer.setAttribute("aria-hidden", String(!next));
      if (next) inputEl.focus();
    }

    function appendMessage(role, html, actionButton) {
      const wrap = document.createElement("div");
      wrap.className = `cb-msg ${role === "user" ? "cb-msg-user" : "cb-msg-bot"}`;
      const bubble = document.createElement("div");
      bubble.className = "cb-bubble";
      bubble.innerHTML = html;
      if (actionButton) {
        const btnWrap = document.createElement("div");
        btnWrap.style.marginTop = "8px";
        const actBtn = document.createElement("button");
        actBtn.className = "btn btn-primary btn-sm";
        actBtn.type = "button";
        actBtn.textContent = actionButton.label;
        actBtn.addEventListener("click", actionButton.onClick);
        btnWrap.appendChild(actBtn);
        bubble.appendChild(btnWrap);
      }
      wrap.appendChild(bubble);
      messagesEl.appendChild(wrap);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return wrap;
    }

    async function handleSend(text) {
      const q = text.trim();
      if (!q) return;
      appendMessage("user", esc(q));
      const previousHistory = conversationHistory.slice();
      conversationHistory.push({ role: "user", text: q });
      inputEl.value = "";

      const ctx = getContext();
      const apiKey = (localStorage.getItem("tt_gemini_api_key") || "").trim();

      // Always execute local actions or fast deterministic queries first if it's a command
      const isCommand =
        q.includes("จัดตารางใหม่") ||
        q.includes("เปลี่ยนชื่อ") ||
        ((q.includes("ส่งออก") || q.includes("เปิด")) && q.includes("pdf"));

      if (apiKey && !isCommand) {
        const loadingMsg = appendMessage("bot", "⏳ กำลังวิเคราะห์ข้อมูลตารางสอน...");
        try {
          const aiText = await answerWithGemini(q, apiKey, ctx, previousHistory);
          loadingMsg.remove();
          appendMessage("bot", formatAiText(aiText));
          conversationHistory.push({ role: "model", text: aiText });
          return;
        } catch (err) {
          loadingMsg.remove();
          const fallback = answerLocally(q, ctx, actions);
          appendMessage("bot", `${fallback.html}<div style="margin-top:6px;font-size:11px;color:#64748b;">(สลับใช้โหมดออฟไลน์เนื่องจากเรียก API ไม่สำเร็จ: ${esc(err.message)})</div>`, fallback.actionButton);
          conversationHistory.push({ role: "model", text: `${fallback.html.replace(/<[^>]*>/g, " ")} (สลับใช้โหมดออฟไลน์เนื่องจากเรียก API ไม่สำเร็จ)` });
          return;
        }
      }

      const res = answerLocally(q, ctx, actions);
      appendMessage("bot", res.html, res.actionButton);
      conversationHistory.push({ role: "model", text: res.html.replace(/<[^>]*>/g, " ") });
    }

    toggleBtn.addEventListener("click", () => toggleDrawer());
    closeBtn.addEventListener("click", () => toggleDrawer(false));
    clearBtn.addEventListener("click", () => {
      conversationHistory.length = 0;
      messagesEl.innerHTML = `
        <div class="cb-msg cb-msg-bot">
          <div class="cb-bubble">เริ่มบทสนทนาใหม่แล้วครับ ต้องการให้ช่วยเรื่องอะไรได้บ้าง?</div>
        </div>
      `;
    });
    settingsBtn.addEventListener("click", () => {
      settingsPanel.style.display = settingsPanel.style.display === "none" ? "block" : "none";
    });
    document.getElementById("cb-save-key").addEventListener("click", () => {
      const val = document.getElementById("cb-api-key").value.trim();
      if (val) localStorage.setItem("tt_gemini_api_key", val);
      else localStorage.removeItem("tt_gemini_api_key");
      document.getElementById("cb-mode-label").textContent = val
        ? "โหมด AI (Gemini) + ข้อมูลสด"
        : "โหมดออฟไลน์อัจฉริยะ (ข้อมูลสด 100%)";
      settingsPanel.style.display = "none";
      appendMessage("bot", val ? "✅ บันทึก Gemini API Key เรียบร้อยครับ" : "✅ สลับเป็นโหมดออฟไลน์เรียบร้อยครับ");
    });

    document.getElementById("cb-chips").addEventListener("click", (e) => {
      const chip = e.target.closest(".cb-chip");
      if (!chip) return;
      handleSend(chip.dataset.prompt);
    });

    formEl.addEventListener("submit", (e) => {
      e.preventDefault();
      handleSend(inputEl.value);
    });
  }

  return { mount, answerLocally };
  
})();
