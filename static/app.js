const state = { data: null, date: '', selectedEmployee: 'E001', trainingEmployee: 'E001', selectedTimeIds: new Set(), timer: { activeIds: new Set(), interval: null }, recognition: null, voiceActive: false, voiceSpeaking: false, voiceRestartTimer: null, voiceLastCommand: '', voiceLastCommandAt: 0, voiceReturnFocus: null, speechVoice: null };

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || '请求没有完成');
  return body;
}

function announce(message) {
  $('#srLive').textContent = '';
  window.setTimeout(() => { $('#srLive').textContent = message; }, 30);
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove('show'), 2800);
  announce(message);
}

function money(value) { return `¥${Number(value).toFixed(2)}`; }
function formatMinutes(minutes) { return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`; }
function employeeById(id) { return state.data.employees.find((employee) => employee.id === id) || state.data.employees[0]; }
function selectedTimeIds() { return [...state.selectedTimeIds].filter((id) => state.data.employees.some((employee) => employee.id === id)); }

async function loadData() {
  const query = new URLSearchParams({ employee: state.selectedEmployee, training_employee: state.trainingEmployee });
  if (state.date) query.set('date', state.date);
  state.data = await api(`/api/bootstrap?${query.toString()}`);
  state.date = state.data.date;
  state.selectedEmployee = state.data.selected_employee;
  state.trainingEmployee = state.data.training_employee;
  state.selectedTimeIds = new Set(selectedTimeIds());
  $('#workDate').value = state.date;
  applySettings(state.data.settings);
  renderAll();
  state.timer.activeIds = new Set(state.data.sessions.filter((session) => session.status === 'active').map((session) => session.employee_id));
  syncTimerUI();
}

function applySettings(settings = {}) {
  document.body.dataset.theme = settings.theme || 'light';
  document.body.classList.toggle('large-text', settings.large_text === '1');
  updateAccessibilityControlLabels();
}

function updateAccessibilityControlLabels() {
  const themeButton = $('#themeBtn');
  const largeTextButton = $('#largeTextBtn');
  const dark = document.body.dataset.theme === 'dark';
  const large = document.body.classList.contains('large-text');
  if (themeButton) {
    themeButton.setAttribute('aria-pressed', String(dark));
    themeButton.setAttribute('aria-label', dark ? '切换浅色模式' : '切换深色模式');
    themeButton.title = dark ? '切换浅色模式' : '切换深色模式';
  }
  if (largeTextButton) {
    largeTextButton.setAttribute('aria-pressed', String(large));
    largeTextButton.setAttribute('aria-label', large ? '关闭大字模式' : '开启大字模式');
    largeTextButton.title = large ? '关闭大字模式' : '开启大字模式';
  }
}

function preferredSpeechVoice(voices = []) {
  const femaleHints = ['晓晓', 'xiaoxiao', '晓伊', 'xiaoyi', '晓涵', 'xiaohan', '晓墨', 'xiaomo', '婷婷', 'ting-ting', '女声', 'female', 'meijia', '美佳', 'samantha'];
  const maleHints = ['云希', 'yunxi', '云扬', 'yunyang', '云健', 'yunjian', '男声', 'male', 'david'];
  return [...voices]
    .filter((voice) => /^zh(?:-|$)/i.test(voice.lang || ''))
    .map((voice) => {
      const label = `${voice.name} ${voice.lang}`.toLowerCase();
      let score = voice.lang.toLowerCase() === 'zh-cn' ? 120 : 80;
      if (femaleHints.some((hint) => label.includes(hint))) score += 200;
      if (maleHints.some((hint) => label.includes(hint))) score -= 180;
      if (/natural|online|enhanced|premium/.test(label)) score += 20;
      if (voice.localService) score += 5;
      return { voice, score };
    })
    .sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name))[0]?.voice || null;
}

function refreshSpeechVoice() {
  if (!('speechSynthesis' in window)) return;
  state.speechVoice = preferredSpeechVoice(window.speechSynthesis.getVoices());
}

function renderAll() {
  const { summary } = state.data;
  $('#metricFilled').innerHTML = `${summary.filled_slots}<span> / ${summary.slot_count} 个岗位</span>`;
  $('#metricAvailability').textContent = summary.available_check ? '所有时段均符合可工作时间' : '有时段需要管理员关注';
  $('#metricTraining').innerHTML = `${summary.training_progress}<span>%</span>`;
  $('#metricTrainingHint').textContent = `${summary.trained_employees} / ${summary.employees} 人已完成四门课程`;
  $('#metricHours').innerHTML = `${(summary.today_minutes / 60).toFixed(1)}<span> 小时</span>`;
  $('#metricPay').textContent = `预计结算 ${money(summary.today_pay)}`;
  $('#metricPeople').innerHTML = `${summary.employees}<span> 人</span>`;
  $('#scheduleRotationStatus').textContent = `当前轮换第 ${summary.schedule_rotation || 0} 轮，每次重新排班都会换一组候选人`;
  populateTrainingEmployeeSelect();
  renderSchedule();
  renderTraining();
  renderPeople();
  renderTimeRoster();
  renderSessions();
  updateSettlement();
  updateLiveSummary();
}

function populateTrainingEmployeeSelect() {
  const select = $('#trainingEmployee');
  if (!select) return;
  select.innerHTML = state.data.employees.map((employee) => `<option value="${employee.id}">${employee.name} · ${employee.training_complete ? '已完成培训' : '需培训'}</option>`).join('');
  select.value = state.trainingEmployee;
}

function renderSchedule() {
  const groups = state.data.shift_templates.map((shift) => {
    const staff = state.data.schedule.filter((item) => item.shift_code === shift.code);
    const headingId = `shift-${shift.code}-heading`;
    const empty = staff.length < shift.need ? `<div class="schedule-gap" role="status">尚缺 ${shift.need - staff.length} 人，需先完成培训</div>` : '';
    return `<article class="shift-row" aria-labelledby="${headingId}"><div class="shift-meta"><span class="shift-time">${shift.start}—${shift.end}</span><h3 id="${headingId}">${shift.name}</h3><small>${shift.role} · ${staff.length}/${shift.need} 人</small></div><div class="shift-staff" role="list" aria-label="${shift.name} 已排班员工">${staff.map((person) => `<div class="staff-slot" role="listitem" aria-label="${person.name}，${person.role}，可工作时段 ${person.availability.replaceAll(',', '、')}，可上岗"><span class="staff-avatar" aria-hidden="true">${person.initials}</span><div class="staff-info"><strong>${person.name} <span class="sr-only">${person.nickname}</span></strong><small>可工作时段：${person.availability.replaceAll(',', ' / ')}</small></div><span class="availability-ok" aria-hidden="true"><i></i>可上岗</span></div>`).join('')}${empty}</div></article>`;
  });
  $('#scheduleBoard').innerHTML = groups.join('');
}

function renderTraining() {
  const employee = employeeById(state.trainingEmployee);
  const trainings = state.data.trainings;
  const completed = trainings.filter((training) => training.completed).length;
  const percent = Math.round(completed / trainings.length * 100);
  $('#trainingEmployeeName').textContent = employee.name;
  $('#trainingProgressText').textContent = `已完成 ${completed} / ${trainings.length} 门必修课`;
  $('#trainingPercent').textContent = `${percent}%`;
  $('#trainingProgressBar').style.width = `${percent}%`;
  $('#trainingProgressRing').setAttribute('aria-valuenow', String(percent));
  $('#trainingProgressRing').setAttribute('aria-valuetext', `培训完成度 ${percent}%`);
  $('#trainingProgressBar').parentElement.setAttribute('aria-valuenow', String(completed));
  $('#trainingLockNote').textContent = employee.training_complete ? '四门课程已完成，可以进入排班和上岗计时' : '四门课程完成后才允许排班和上岗';
  $('.progress-ring').style.background = `radial-gradient(var(--panel) 59%, transparent 60%), conic-gradient(var(--teal) 0 ${percent}%, var(--teal-soft) ${percent}% 100%)`;
  $('#trainingList').innerHTML = trainings.map((training, index) => `<article class="training-card ${training.completed ? 'completed' : ''}" aria-label="${training.title}，${training.completed ? '已完成' : '未完成'}"><div class="training-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</div><div><h3>${training.title}</h3><p>${training.category} · ${training.minutes} 分钟 · ${training.detail}</p></div><button class="btn ${training.completed ? 'secondary' : 'primary'} training-checkin" data-training="${training.id}" aria-label="${training.completed ? `${training.title}，已完成` : `完成${training.title}培训打卡`}" ${training.completed ? 'disabled' : ''}>${training.completed ? '已完成' : '完成打卡'}</button></article>`).join('');
  $$('.training-checkin').forEach((button) => button.addEventListener('click', () => checkinTraining(button.dataset.training)));
}

function renderPeople() {
  const term = ($('#peopleSearch').value || '').trim().toLowerCase();
  const people = state.data.employees.filter((employee) => `${employee.name}${employee.nickname}${employee.role}`.toLowerCase().includes(term));
  $('#peopleResult').textContent = `显示 ${people.length} 人`;
  $('#peopleGrid').innerHTML = people.map((employee) => {
    const slots = employee.availability.split(',').map((slot) => slot.split('-'));
    const editorId = `availability-${employee.id}`;
    return `<article class="person-card"><div class="person-top"><span class="person-avatar" aria-hidden="true">${employee.initials}</span><div><strong>${employee.name}</strong><small>${employee.nickname} · ${employee.id}</small></div></div><span class="role-pill">${employee.role}</span><div class="person-detail"><b>培训</b><span class="${employee.training_complete ? 'person-ok' : 'person-warn'}">${employee.training_completed_count} / 4 门 · ${employee.training_complete ? '已完成，可上岗' : '未完成，需先学习'}</span></div><fieldset class="availability-editor" ${employee.training_complete ? '' : 'disabled'} aria-describedby="${editorId}-hint"><legend>可工作时段</legend><div class="availability-slot-list">${slots.map((slot, index) => `<div class="availability-slot"><span class="slot-name">时段${index + 1}</span><label><span class="sr-only">${employee.name} 时段${index + 1} 开始</span><input type="time" class="availability-time" data-part="start" value="${slot[0]}" aria-label="${employee.name} 时段${index + 1} 开始"></label><span aria-hidden="true">至</span><label><span class="sr-only">${employee.name} 时段${index + 1} 结束</span><input type="time" class="availability-time" data-part="end" value="${slot[1]}" aria-label="${employee.name} 时段${index + 1} 结束"></label></div>`).join('')}</div><button type="button" class="text-button availability-save" data-employee="${employee.id}" ${employee.training_complete ? '' : 'disabled'}>保存时段</button><small class="availability-hint" id="${editorId}-hint">${employee.training_complete ? '调整后会立即重新排班' : '完成四门培训后可调整'}</small></fieldset><div class="person-detail"><b>时薪</b><span>¥${employee.hourly_rate} / 小时</span></div></article>`;
  }).join('');
  $$('.availability-save').forEach((button) => button.addEventListener('click', () => saveAvailability(button.dataset.employee, button.closest('.availability-editor'))));
}

function timeValueToMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

async function saveAvailability(employeeId, editor) {
  const slots = [...editor.querySelectorAll('.availability-slot')].map((slot) => ({
    start: slot.querySelector('[data-part="start"]').value,
    end: slot.querySelector('[data-part="end"]').value,
  }));
  const parsed = slots.map((slot) => ({ ...slot, startMinutes: timeValueToMinutes(slot.start), endMinutes: timeValueToMinutes(slot.end) }));
  if (parsed.some((slot) => slot.startMinutes === null || slot.endMinutes === null || slot.startMinutes >= slot.endMinutes)) {
    showToast('请填写有效时段，并确保结束时间晚于开始时间');
    return;
  }
  const ordered = [...parsed].sort((a, b) => a.startMinutes - b.startMinutes);
  if (ordered.some((slot, index) => index > 0 && slot.startMinutes < ordered[index - 1].endMinutes)) {
    showToast('工作时段不能互相重叠');
    return;
  }
  try {
    const result = await api('/api/employee/availability', { method: 'POST', body: JSON.stringify({ employee_id: employeeId, date: state.date, slots }) });
    await loadData();
    const coverage = result.filled_slots === result.slot_count ? '排班已排满' : `当前排班 ${result.filled_slots}/${result.slot_count}，请检查其他员工时段`;
    showToast(`已保存${employeeById(employeeId).name}的工作时段，并完成第 ${result.rotation_round} 轮排班。${coverage}`);
  } catch (error) {
    showToast(error.message);
  }
}

function employeeSessions(employeeId) { return state.data.sessions.filter((session) => session.employee_id === employeeId); }
function sessionSeconds(session, now = Date.now()) {
  if (session.status !== 'active' && Number(session.seconds) > 0) return Number(session.seconds);
  const startedAt = Date.parse(session.started_at);
  if (!Number.isFinite(startedAt)) return Number(session.minutes || 0) * 60;
  const endedAt = session.status === 'active' || !session.ended_at ? now : Date.parse(session.ended_at);
  return Math.max(0, Math.floor((endedAt - startedAt) / 1000));
}
function employeeSeconds(employeeId, now = Date.now()) { return employeeSessions(employeeId).reduce((total, session) => total + sessionSeconds(session, now), 0); }
function employeeCompletedSeconds(employeeId) { return employeeSessions(employeeId).filter((session) => session.status === 'completed').reduce((total, session) => total + sessionSeconds(session), 0); }
function employeeIsActive(employeeId) { return employeeSessions(employeeId).some((session) => session.status === 'active'); }
function formatClock(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  return [Math.floor(safeSeconds / 3600), Math.floor((safeSeconds % 3600) / 60), safeSeconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
}
function formatClockForScreenReader(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return `${hours} 小时 ${minutes} 分 ${remainder} 秒`;
}
function employeeEstimatedPay(employeeId, now = Date.now()) {
  const employee = employeeById(employeeId);
  return employeeSeconds(employeeId, now) / 3600 * employee.hourly_rate;
}
function employeeActualPay(employeeId) {
  const employee = employeeById(employeeId);
  return employeeCompletedSeconds(employeeId) / 3600 * employee.hourly_rate;
}
function updateLiveSummary() {
  if (!state.data) return;
  const seconds = state.data.sessions.reduce((total, session) => total + sessionSeconds(session), 0);
  const pay = state.data.sessions.reduce((total, session) => total + sessionSeconds(session) / 3600 * session.hourly_rate, 0);
  $('#metricHours').innerHTML = (seconds / 3600).toFixed(2) + '<span> 小时</span>';
  $('#metricPay').textContent = '预计结算 ' + money(pay);
}

function renderTimeRoster() {
  const rows = state.data.employees.map((employee) => {
    const seconds = employeeSeconds(employee.id);
    const completedSeconds = employeeCompletedSeconds(employee.id);
    const active = employeeIsActive(employee.id);
    const selected = state.selectedTimeIds.has(employee.id);
    const disabled = employee.training_complete ? '' : 'disabled';
    const status = active ? '<span class="status-pill status-running">进行中</span>' : employee.training_complete ? '<span class="status-pill">可上岗</span>' : '<span class="status-pill status-blocked">需培训</span>';
    const actualPay = completedSeconds ? money(employeeActualPay(employee.id)) : active ? '待结束' : '¥0.00';
    return `<tr class="${selected ? 'selected-row' : ''} ${employee.training_complete ? '' : 'blocked-row'}"><td><input type="checkbox" class="time-check" data-id="${employee.id}" aria-label="选择${employee.name}，${employee.training_complete ? '已完成培训' : '尚未完成培训'}" ${selected ? 'checked' : ''} ${disabled}></td><th scope="row"><strong>${employee.name}</strong><small class="table-subtext">${employee.role} · ${employee.id}</small></th><td><span class="training-state ${employee.training_complete ? 'training-done' : 'training-todo'}">${employee.training_completed_count}/4 ${employee.training_complete ? '已完成' : '未完成'}</span></td><td class="time-value" aria-label="${employee.name}今日工时 ${formatClockForScreenReader(seconds)}">${formatClock(seconds)}</td><td>${seconds ? money(employeeEstimatedPay(employee.id)) : '¥0.00'}</td><td class="actual-pay-value">${actualPay}</td><td>${status}</td></tr>`;
  });
  $('#timeRosterTable').innerHTML = rows.join('');
  $('#timeRosterMeta').textContent = `已选 ${selectedTimeIds().length} 人 · 今日 ${state.data.sessions.length} 条记录`;
  $$('.time-check').forEach((checkbox) => checkbox.addEventListener('change', () => { if (checkbox.checked) state.selectedTimeIds.add(checkbox.dataset.id); else state.selectedTimeIds.delete(checkbox.dataset.id); updateTimeControls(); updateSettlement(); }));
  $('#selectAllTime').checked = state.data.employees.filter((employee) => employee.training_complete).every((employee) => state.selectedTimeIds.has(employee.id));
}

function renderSessions() {
  const sessions = state.data.sessions;
  $('#sessionMeta').textContent = `本日 ${sessions.length} 条记录`;
  $('#sessionTable').innerHTML = sessions.length ? sessions.map((session) => `<tr><td>${session.name}</td><td>${session.started_at.slice(11, 19)}</td><td>${session.ended_at ? session.ended_at.slice(11, 19) : '进行中'}</td><td>${formatClock(sessionSeconds(session))}</td><td>${session.status === 'completed' ? money(session.seconds / 3600 * session.hourly_rate) : '待结束'}</td><td><span class="status-pill ${session.status === 'active' ? 'status-running' : ''}">${session.status === 'active' ? '进行中' : '已完成'}</span></td></tr>`).join('') : '<tr><td colspan="6">今天还没有上岗记录</td></tr>';
}

function updateSettlement() {
  const ids = selectedTimeIds();
  const seconds = ids.reduce((total, id) => total + employeeSeconds(id), 0);
  const actualPay = ids.reduce((total, id) => total + employeeActualPay(id), 0);
  const expectedPay = ids.reduce((total, id) => total + employeeEstimatedPay(id), 0);
  const activeCount = ids.filter((id) => state.timer.activeIds.has(id)).length;
  $('#settlementName').textContent = ids.length ? `${ids.length} 位员工的今日记录` : '已选员工的今日记录';
  $('#settlementTotal').textContent = money(expectedPay);
  $('#settlementActualPay').textContent = money(actualPay);
  $('#settlementFormula').textContent = ids.length ? `选中 ${ids.length} 人 · 合计 ${formatClock(seconds)}` : '先在下方选择员工';
  $('#settlementSeconds').textContent = formatClock(seconds);
  $('#settlementRate').textContent = `${ids.length} 人`;
  $('#settlementBadge').textContent = activeCount ? `${activeCount} 人计时中` : '可结算';
}

function updateTimeControls() {
  const ids = selectedTimeIds();
  const activeCount = ids.filter((id) => state.timer.activeIds.has(id)).length;
  $('#timeSelectionCount').textContent = `已选择 ${ids.length} 人`;
  $('#startTimerBtn').disabled = ids.length === 0;
  $('#stopTimerBtn').disabled = activeCount === 0;
  $('#timerState').textContent = activeCount ? `${activeCount} 人进行中` : '待上岗';
  const timerValue = activeCount === 1 ? getActiveClock(ids[0]) : '--:--:--';
  $('#timerValue').textContent = timerValue;
  const activeSession = activeCount === 1 ? state.data.sessions.find((session) => session.employee_id === ids[0] && session.status === 'active') : null;
  $('#timerValue').setAttribute('aria-label', activeSession ? `累计工时 ${formatClockForScreenReader(sessionSeconds(activeSession))}` : '尚未开始计时');
  $('#timerHint').textContent = activeCount ? '已选人员的计时会在表格中逐行累计' : '在下方表格勾选员工后批量操作';
  updateSettlement();
}

function getActiveClock(employeeId) {
  const session = state.data.sessions.find((item) => item.employee_id === employeeId && item.status === 'active');
  if (!session) return '00:00:00';
  const elapsed = Math.max(0, Math.floor((Date.now() - new Date(session.started_at).getTime()) / 1000));
  return `${String(Math.floor(elapsed / 3600)).padStart(2, '0')}:${String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
}

function refreshLiveRows() {
  const now = Date.now();
  $$('.time-check').forEach((checkbox) => {
    const employee = employeeById(checkbox.dataset.id);
    const row = checkbox.closest('tr');
    if (!row) return;
    const seconds = employeeSeconds(employee.id, now);
    row.querySelector('.time-value').textContent = formatClock(seconds);
    row.querySelector('.time-value').setAttribute('aria-label', `${employee.name}今日工时 ${formatClockForScreenReader(seconds)}`);
    row.cells[4].textContent = seconds ? money(employeeEstimatedPay(employee.id, now)) : '¥0.00';
  });
  updateSettlement();
}

function syncTimerUI() {
  updateTimeControls();
  window.clearInterval(state.timer.interval);
  if (state.timer.activeIds.size) {
    state.timer.interval = window.setInterval(() => {
      refreshLiveRows();
      renderSessions();
      updateTimeControls();
      updateLiveSummary();
    }, 1000);
  }
}

function switchView(view, { announceChange = true } = {}) {
  const titles = { schedule: '今日排班', time: '上岗计时', training: '培训打卡', people: '员工档案', guide: '使用说明' };
  if (!titles[view]) return;
  $$('.nav-item,.mobile-nav-item').forEach((item) => {
    const active = item.dataset.view === view;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  $$('.view-panel').forEach((panel) => {
    const active = panel.dataset.panel === view;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
    panel.setAttribute('aria-hidden', String(!active));
  });
  $('#pageTitle').textContent = titles[view];
  const heading = $(`#view-${view} h2`);
  if (heading) {
    heading.setAttribute('tabindex', '-1');
    window.setTimeout(() => heading.focus({ preventScroll: true }), 0);
  } else {
    $('#mainContent').focus({ preventScroll: true });
  }
  if (announceChange) announce(`已打开${titles[view]}`);
}

async function generateSchedule() {
  try { const result = await api('/api/schedule/generate', { method: 'POST', body: JSON.stringify({ date: $('#workDate').value }) }); await loadData(); showToast(`已完成第 ${result.rotation_round} 轮重新排班，符合资格和时段的员工已轮换`); } catch (error) { showToast(error.message); }
}

async function checkinTraining(trainingId) {
  try { await api('/api/training/checkin', { method: 'POST', body: JSON.stringify({ employee_id: state.trainingEmployee, training_id: trainingId }) }); await loadData(); showToast(`${employeeById(state.trainingEmployee).name} 的培训已打卡，状态已实时更新`); } catch (error) { showToast(error.message); }
}

async function startTimer() {
  const ids = selectedTimeIds();
  if (!ids.length) { showToast('请先在全员上岗表中勾选员工'); return; }
  try { const result = await api('/api/session/start', { method: 'POST', body: JSON.stringify({ employee_ids: ids, date: state.date }) }); state.timer.activeIds = new Set([...state.timer.activeIds, ...result.employee_ids]); await loadData(); showToast(`已同时开始 ${result.employee_ids.length} 位员工的上岗计时`); } catch (error) { showToast(error.message); }
}

async function stopTimer() {
  const ids = selectedTimeIds();
  const activeIds = ids.filter((id) => state.timer.activeIds.has(id));
  if (!activeIds.length) { showToast('请先勾选正在计时的员工'); return; }
  try { const result = await api('/api/session/stop', { method: 'POST', body: JSON.stringify({ employee_ids: activeIds }) }); state.timer.activeIds = new Set([...state.timer.activeIds].filter((id) => !activeIds.includes(id))); await loadData(); showToast(`已结束 ${result.stopped.length} 位员工的计时，共 ${result.minutes} 分钟`); } catch (error) { showToast(error.message); }
}

async function saveSetting(payload) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) }); } catch (error) { showToast(error.message); } }

function speak(text) {
  if (!('speechSynthesis' in window)) { showToast('当前浏览器不支持语音播报'); return; }
  refreshSpeechVoice();
  window.clearTimeout(state.voiceRestartTimer);
  const recognition = state.recognition;
  if (recognition) { recognition.onend = null; try { recognition.stop(); } catch {} state.recognition = null; }
  window.speechSynthesis.cancel();
  state.voiceSpeaking = true;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = state.speechVoice?.lang || 'zh-CN';
  if (state.speechVoice) utterance.voice = state.speechVoice;
  utterance.rate = 0.9;
  utterance.pitch = 1.06;
  utterance.onend = () => {
    state.voiceSpeaking = false;
    if (state.voiceActive) state.voiceRestartTimer = window.setTimeout(() => startRecognition(), 350);
  };
  window.speechSynthesis.speak(utterance);
  announce(text);
}

function openVoiceDialog() {
  state.voiceActive = true;
  state.voiceReturnFocus = document.activeElement;
  $('#voiceDialog').hidden = false;
  $('#voiceDialog').setAttribute('aria-hidden', 'false');
  window.setTimeout(() => $('#closeVoiceBtn').focus(), 0);
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    $('#voiceStatus').textContent = '当前浏览器没有语音转文字接口，请使用支持 Web Speech API 的浏览器，或使用键盘和按钮操作。';
    return;
  }
  startRecognition();
}
function closeVoiceDialog() {
  state.voiceActive = false;
  window.clearTimeout(state.voiceRestartTimer);
  const recognition = state.recognition;
  state.recognition = null;
  if (recognition) { recognition.onend = null; try { recognition.stop(); } catch {} }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  state.voiceSpeaking = false;
  $('#voiceDialog').hidden = true;
  $('#voiceDialog').setAttribute('aria-hidden', 'true');
  $('#voiceOrb').classList.remove('listening');
  if (state.voiceReturnFocus && typeof state.voiceReturnFocus.focus === 'function') {
    state.voiceReturnFocus.focus({ preventScroll: true });
  }
  state.voiceReturnFocus = null;
}

function normalizeVoiceText(text) {
  return String(text || '').toLowerCase()
    .replace(/[，。！？、,.!?；;：:“”"'‘’（）()【】[\]<>]/g, '')
    .replace(/\s+/g, '')
    .replace(/派班|排版|排版表|排班表/g, '排班')
    .replace(/记时|计薪/g, '计时')
    .replace(/工作计时|上班计时/g, '上岗计时')
    .replace(/上工|上冈|上班/g, '上岗')
    .replace(/开工|启动计时|开始工作|开始上工/g, '开始上岗')
    .replace(/收工|下班打卡|结束工作|停止上工|停止工作/g, '结束上岗')
    .replace(/黑色|暗色|夜间模式|夜班模式/g, '深色')
    .replace(/白色|日间模式|白天模式/g, '浅色')
    .replace(/大字体|大字号|放大文字|无障碍大字/g, '大字');
}

function voiceHas(text, ...terms) { return terms.some((term) => text.includes(term)); }

function voiceEmployeeFromText(text) {
  if (!state.data?.employees) return null;
  return state.data.employees.find((employee) => voiceHas(text, employee.name.toLowerCase(), employee.nickname.toLowerCase(), employee.id.toLowerCase())) || null;
}

function voiceHelpText() {
  return '可以说：打开今日排班、重新排班、打开上岗计时、选择可上岗、开始上岗、结束计时、清空选择、打开培训打卡、选择员工加姓名、完成培训打卡、打开员工档案、搜索员工加姓名、查看使用说明、朗读当前页面、开启大字模式、关闭大字模式、切换深色模式、切换浅色模式、再次聆听或关闭语音操作。';
}

function voiceCommandScore(text) {
  const normalized = normalizeVoiceText(text);
  const groups = [
    ['重新排班', '换一批', '换人', '生成排班', '刷新排班', '重排'],
    ['选择可上岗', '选择能上岗', '选择已培训', '全选可上岗', '全选合格', '全选员工'],
    ['清空选择', '取消选择', '取消全选', '清除选择'],
    ['结束计时', '结束上岗', '停止计时', '停止上岗', '结束工作', '下班'],
    ['开始上岗', '开始计时', '开始工作', '启动计时', '开工'],
    ['今日排班', '排班页面', '排班工作台', '排班'],
    ['上岗计时', '计时页面', '计时工作台'],
    ['培训打卡', '培训页面', '培训工作台', '完成培训', '打卡培训', '培训'],
    ['员工档案', '员工页面', '员工工作台', '员工'],
    ['使用说明', '项目说明', '说明书', '说明', '帮助', '怎么用'],
    ['选择员工', '切换员工', '培训员工', '给员工培训'],
    ['深色'], ['浅色'], ['大字'], ['再次聆听', '重听'], ['播报指令', '语音帮助'], ['关闭语音', '结束语音'], ['搜索员工', '查找员工'], ['朗读', '播报', '读屏', '读一下', '念一遍'],
  ];
  return groups.reduce((score, terms) => score + (terms.some((term) => normalized.includes(term)) ? 100 + Math.max(...terms.filter((term) => normalized.includes(term)).map((term) => term.length)) : 0), 0);
}

function bestVoiceCandidate(result) {
  const candidates = Array.from(result).map((item) => item?.transcript || '').filter(Boolean);
  if (!candidates.length) return '';
  return candidates
    .map((text, index) => ({ text, index, score: voiceCommandScore(text), confidence: Number(result[index]?.confidence) || 0 }))
    .sort((a, b) => b.score - a.score || b.confidence - a.confidence || a.index - b.index)[0].text;
}

function startRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { $('#voiceStatus').textContent = '当前浏览器没有语音转文字接口，请使用键盘或点击按钮操作。'; return; }
  state.voiceActive = true;
  window.clearTimeout(state.voiceRestartTimer);
  const oldRecognition = state.recognition;
  if (oldRecognition) { oldRecognition.onend = null; try { oldRecognition.stop(); } catch {} }
  const recognition = new Recognition();
  let pendingInterimText = '';
  state.recognition = recognition;
  recognition.lang = 'zh-CN';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 5;
  recognition.onstart = () => { $('#voiceOrb').classList.add('listening'); $('#voiceStatus').textContent = '正在聆听，可以说一句操作'; $('#voiceTranscript').textContent = '正在听…'; };
  recognition.onerror = (event) => {
    $('#voiceOrb').classList.remove('listening');
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      state.voiceActive = false;
      $('#voiceStatus').textContent = '浏览器没有授予麦克风权限，请允许麦克风后再试。';
    } else {
      $('#voiceStatus').textContent = '没有听清，马上继续聆听，请再说一次。';
    }
  };
  recognition.onend = () => {
    if (state.recognition !== recognition) return;
    $('#voiceOrb').classList.remove('listening');
    if (state.voiceActive) {
      if (pendingInterimText && voiceCommandScore(pendingInterimText) > 0) {
        const fallbackText = pendingInterimText;
        pendingInterimText = '';
        const now = Date.now();
        if (fallbackText === state.voiceLastCommand && now - state.voiceLastCommandAt < 1600) {
          state.voiceRestartTimer = window.setTimeout(() => startRecognition(), 250);
          return;
        }
        state.voiceLastCommand = fallbackText;
        state.voiceLastCommandAt = now;
        $('#voiceTranscript').textContent = fallbackText;
        $('#voiceStatus').textContent = `已识别“${fallbackText}”，正在执行`;
        executeVoiceCommand(fallbackText);
        if (state.voiceActive) state.voiceRestartTimer = window.setTimeout(() => startRecognition(), 450);
        return;
      }
      $('#voiceStatus').textContent = '可以继续说下一条操作';
      state.voiceRestartTimer = window.setTimeout(() => startRecognition(), 250);
    }
  };
  recognition.onresult = (event) => {
    let finalText = '';
    let interimText = '';
    for (let index = 0; index < event.results.length; index += 1) {
      const transcript = bestVoiceCandidate(event.results[index]);
      if (event.results[index].isFinal) finalText += transcript;
      else interimText += transcript;
    }
    const displayText = (finalText || interimText).trim();
    if (displayText) $('#voiceTranscript').textContent = displayText;
    if (!finalText.trim()) { pendingInterimText = interimText.trim(); return; }
    pendingInterimText = '';
    const commandText = finalText.trim();
    const now = Date.now();
    if (commandText === state.voiceLastCommand && now - state.voiceLastCommandAt < 1600) return;
    state.voiceLastCommand = commandText;
    state.voiceLastCommandAt = now;
    $('#voiceStatus').textContent = `已识别“${commandText}”，正在执行`;
    try { recognition.stop(); } catch {}
    executeVoiceCommand(commandText);
  };
  try { recognition.start(); } catch { $('#voiceStatus').textContent = '语音启动中，请稍候再说。'; }
}

function executeVoiceCommand(text) {
  const lower = normalizeVoiceText(text);
  const mentionedEmployee = voiceEmployeeFromText(lower);
  const keepVoiceDialogOpen = voiceHas(lower, '再次聆听', '重听', '播报指令', '语音帮助');
  if (voiceCommandScore(lower) > 0 && !keepVoiceDialogOpen) closeVoiceDialog();
  if (voiceHas(lower, '关闭语音', '结束语音')) { closeVoiceDialog(); return; }
  if (voiceHas(lower, '再次聆听', '重听')) { startRecognition(); return; }
  if (voiceHas(lower, '播报指令', '语音帮助')) { speak(voiceHelpText()); return; }
  if (voiceHas(lower, '完成培训', '打卡培训', '完成课程')) { switchView('training'); checkinNextTraining(); return; }
  if (mentionedEmployee && voiceHas(lower, '选择员工', '切换员工', '培训员工', '给员工培训')) { selectTrainingEmployeeByVoice(mentionedEmployee); return; }
  if (mentionedEmployee && voiceHas(lower, '搜索员工', '查找员工', '查员工', '查看员工')) { searchPeopleByVoice(mentionedEmployee); return; }
  if (voiceHas(lower, '重新排班', '轮换排班', '换一批', '换人', '生成排班', '刷新排班', '重排')) { switchView('schedule'); generateSchedule(); return; }
  if (voiceHas(lower, '选择可上岗', '选择能上岗', '选择已培训', '选择全部可上岗', '全选可上岗', '全选合格')) { switchView('time'); selectEligibleTime(); return; }
  if (voiceHas(lower, '全选员工', '选择全部')) { switchView('time'); selectEligibleTime(); return; }
  if (voiceHas(lower, '清空选择', '取消选择', '取消全选', '清除选择')) { switchView('time'); clearTimeSelection(); return; }
  if (voiceHas(lower, '结束计时', '结束上岗', '停止计时', '停止上岗', '结束工作', '下班')) { switchView('time'); stopTimer(); return; }
  if (voiceHas(lower, '开始上岗', '开始计时', '开始工作', '启动计时', '开工')) { switchView('time'); startTimer(); return; }
  if (voiceHas(lower, '排班')) { switchView('schedule'); showToast('已打开今日排班'); return; }
  if (voiceHas(lower, '上岗计时', '计时页面', '计时工作台', '打开计时')) { switchView('time'); speak('已打开上岗计时'); return; }
  if (voiceHas(lower, '培训')) { switchView('training'); speak('已打开培训打卡，请先选择员工'); return; }
  if (voiceHas(lower, '员工')) { switchView('people'); speak('已打开员工档案'); return; }
  if (voiceHas(lower, '说明', '帮助', '怎么用')) { switchView('guide'); speak('已打开使用说明'); return; }
  if (voiceHas(lower, '关闭深色', '关闭暗色')) { if (document.body.dataset.theme === 'dark') toggleTheme(); else speak('当前已经是浅色模式'); return; }
  if (voiceHas(lower, '开启深色', '打开深色', '切换深色')) { if (document.body.dataset.theme === 'dark') speak('当前已经是深色模式'); else toggleTheme(); return; }
  if (voiceHas(lower, '深色')) { if (document.body.dataset.theme === 'dark') speak('当前已经是深色模式'); else toggleTheme(); return; }
  if (voiceHas(lower, '关闭浅色')) { if (document.body.dataset.theme === 'dark') speak('当前已经是深色模式'); else speak('当前已经是浅色模式'); return; }
  if (voiceHas(lower, '白天', '浅色')) { if (document.body.dataset.theme === 'dark') toggleTheme(); else speak('当前已经是浅色模式'); return; }
  if (voiceHas(lower, '关闭大字')) { if (document.body.classList.contains('large-text')) toggleLargeText(); else speak('大字模式当前已经关闭'); return; }
  if (voiceHas(lower, '开启大字', '打开大字')) { if (document.body.classList.contains('large-text')) speak('大字模式当前已经开启'); else toggleLargeText(); return; }
  if (voiceHas(lower, '大字', '字体')) { toggleLargeText(); return; }
  if (voiceHas(lower, '朗读', '播报', '读屏', '读一下', '念一遍')) { speakCurrentView(); return; }
  showToast(`没有识别到可执行指令：“${text}”`);
  speak('没有匹配到操作。');
}

function speakCurrentView() {
  const active = $('.view-panel.active');
  if (active.dataset.panel === 'schedule') speak(`当前是今日排班，已排 ${state.data.summary.filled_slots} 个岗位，共 ${state.data.summary.slot_count} 个岗位，${state.data.summary.available_check ? '所有时段符合可工作时间' : '有时段需要关注'}`);
  else if (active.dataset.panel === 'time') speak(`当前已选择 ${selectedTimeIds().length} 位员工，${$('#settlementFormula').textContent}，预计应付${$('#settlementTotal').textContent}，实际付款${$('#settlementActualPay').textContent}`);
  else if (active.dataset.panel === 'training') speak(`当前员工${$('#trainingEmployeeName').textContent}，${$('#trainingProgressText').textContent}。${$('#trainingLockNote').textContent}`);
  else speak(active.innerText.slice(0, 280));
}

function toggleTheme() { const theme = document.body.dataset.theme === 'dark' ? 'light' : 'dark'; document.body.dataset.theme = theme; updateAccessibilityControlLabels(); saveSetting({ theme }); showToast(theme === 'dark' ? '已切换到深色模式' : '已切换到白天模式'); }
function toggleLargeText() { const large = !document.body.classList.contains('large-text'); document.body.classList.toggle('large-text', large); updateAccessibilityControlLabels(); saveSetting({ large_text: large ? '1' : '0' }); showToast(large ? '已开启大字模式' : '已恢复标准字号'); }
function selectEligibleTime() {
  state.selectedTimeIds = new Set(state.data.employees.filter((employee) => employee.training_complete).map((employee) => employee.id));
  renderTimeRoster();
  updateTimeControls();
  showToast(`已选择 ${state.selectedTimeIds.size} 位完成培训的员工`);
}

function clearTimeSelection() {
  state.selectedTimeIds = new Set();
  renderTimeRoster();
  updateTimeControls();
  showToast('已清空计时人员选择');
}

async function selectTrainingEmployeeByVoice(employee) {
  try {
    state.trainingEmployee = employee.id;
    await saveSetting({ training_employee: state.trainingEmployee });
    await loadData();
    switchView('training');
    speak(`已选择${employee.name}，${$('#trainingProgressText').textContent}`);
  } catch (error) {
    showToast(error.message);
  }
}

function searchPeopleByVoice(employee) {
  switchView('people');
  $('#peopleSearch').value = employee.name;
  renderPeople();
  speak(`已筛选员工档案，当前是${employee.name}`);
}

async function checkinNextTraining() {
  const next = state.data.trainings.find((training) => !training.completed);
  if (!next) {
    speak(`${employeeById(state.trainingEmployee).name} 已完成全部培训`);
    return;
  }
  try {
    await api('/api/training/checkin', { method: 'POST', body: JSON.stringify({ employee_id: state.trainingEmployee, training_id: next.id }) });
    await loadData();
    speak(`已完成${next.title}培训打卡，${$('#trainingProgressText').textContent}`);
  } catch (error) {
    showToast(error.message);
  }
}

function bindEvents() {
  $$('.nav-item,.mobile-nav-item').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.view)));
  $('#workDate').addEventListener('change', async (event) => { state.date = event.target.value; await loadData(); showToast('已加载所选工作日的数据'); });
  $('#refreshScheduleBtn').addEventListener('click', generateSchedule); $('#speakTimeBtn').addEventListener('click', speakCurrentView); $('#speakTrainingBtn').addEventListener('click', speakCurrentView);
  $('#speakGuideBtn').addEventListener('click', () => speak($('#view-guide').innerText.slice(0, 600)));
  $('#voiceBtn').addEventListener('click', openVoiceDialog); $('#closeVoiceBtn').addEventListener('click', closeVoiceDialog); $('#voiceRetryBtn').addEventListener('click', startRecognition); $('#voiceSpeakHelpBtn').addEventListener('click', () => speak(voiceHelpText())); $('#themeBtn').addEventListener('click', toggleTheme); $('#largeTextBtn').addEventListener('click', toggleLargeText);
  $('#startTimerBtn').addEventListener('click', startTimer); $('#stopTimerBtn').addEventListener('click', stopTimer); $('#timeSelectEligibleBtn').addEventListener('click', selectEligibleTime);
  $('#selectAllTime').addEventListener('change', (event) => { const eligible = state.data.employees.filter((employee) => employee.training_complete).map((employee) => employee.id); state.selectedTimeIds = event.target.checked ? new Set(eligible) : new Set(); renderTimeRoster(); updateTimeControls(); });
  $('#trainingEmployee').addEventListener('change', async (event) => { state.trainingEmployee = event.target.value; await saveSetting({ training_employee: state.trainingEmployee }); await loadData(); showToast(`已切换到${employeeById(state.trainingEmployee).name}的培训记录`); });
  $('#peopleSearch').addEventListener('input', renderPeople);
  document.addEventListener('keydown', (event) => {
    if (state.voiceActive && !$('#voiceDialog').hidden) {
      if (event.key === 'Escape') { event.preventDefault(); closeVoiceDialog(); return; }
      if (event.key === 'Tab') {
        const focusable = $$('#voiceDialog button:not([disabled]), #voiceDialog [href], #voiceDialog input:not([disabled]), #voiceDialog select:not([disabled])');
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    if (!event.altKey) return;
    const views = { '1': 'schedule', '2': 'time', '3': 'training', '4': 'people', '5': 'guide' };
    if (views[event.key]) { event.preventDefault(); switchView(views[event.key]); }
  });
}

async function boot() {
  bindEvents();
  if ('speechSynthesis' in window) {
    refreshSpeechVoice();
    window.speechSynthesis.addEventListener('voiceschanged', refreshSpeechVoice);
  }
  try { await loadData(); const initialView = new URLSearchParams(window.location.search).get('view'); switchView(['schedule', 'time', 'training', 'people', 'guide'].includes(initialView) ? initialView : 'schedule', { announceChange: false }); } catch (error) { showToast(`后端连接失败：${error.message}`); }
}

boot();
