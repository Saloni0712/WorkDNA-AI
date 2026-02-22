/* =============================================
   WorkDNA — Shared Frontend Logic
   Auth, dark mode, navigation, modal, task CRUD
   ============================================= */

const API_BASE = window.location.origin;

// ─── Auth Helpers ───
function getToken() {
    return localStorage.getItem('workdna-token');
}

function authHeaders() {
    const token = getToken();
    return {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
}

function checkAuth() {
    const token = getToken();
    const page = window.location.pathname.split('/').pop() || '';
    const publicPages = ['login.html', 'signup.html', 'index.html', ''];
    const isPublic = publicPages.includes(page);

    if (!token && !isPublic) {
        window.location.href = 'index.html';
        return false;
    }
    return true;
}

async function loadUserProfile() {
    const token = getToken();
    if (!token) return;

    try {
        const res = await fetch(`${API_BASE}/auth/me`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (res.status === 401) {
            // Token expired — clear and redirect
            localStorage.removeItem('workdna-token');
            localStorage.removeItem('workdna-access-token');
            localStorage.removeItem('workdna-refresh-token');
            window.location.href = 'login.html';
            return;
        }

        if (!res.ok) return;

        const user = await res.json();

        // Update all user display elements on the page
        document.querySelectorAll('.user-display-name').forEach(el => {
            el.innerText = user.name || user.email;
        });

        document.querySelectorAll('.user-display-email').forEach(el => {
            el.innerText = user.email;
        });

        // Update avatar initials
        document.querySelectorAll('.user-avatar').forEach(el => {
            const name = user.name || user.email;
            const initials = name.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2);
            el.innerText = initials;
        });

        // Update welcome message on dashboard
        const welcomeH1 = document.querySelector('#dashboard-view .view-header h1');
        if (welcomeH1) {
            const firstName = (user.name || user.email).split(' ')[0];
            welcomeH1.innerText = `Welcome back, ${firstName}`;
        }

        return user;
    } catch (err) {
        console.error('Failed to load user profile:', err);
    }
}

// ─── Dark Mode ───
function initDarkMode() {
    const saved = localStorage.getItem('workdna-dark-mode');
    if (saved === 'true') {
        document.documentElement.setAttribute('data-theme', 'dark');
    }
    document.querySelectorAll('#dark-mode-toggle').forEach(toggle => {
        toggle.checked = saved === 'true';
        toggle.addEventListener('change', () => {
            const isDark = toggle.checked;
            document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
            localStorage.setItem('workdna-dark-mode', isDark);
            document.querySelectorAll('#dark-mode-toggle').forEach(t => t.checked = isDark);
        });
    });
}

// ─── Navigation active state ───
function initNavigation() {
    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    document.querySelectorAll('.nav-item').forEach(item => {
        const href = item.getAttribute('href');
        item.classList.remove('active');
        if (href === currentPage || (currentPage === '' && href === 'index.html')) {
            item.classList.add('active');
        }
    });
}

// ─── Modal Logic ───
function toggleModal(show) {
    const modal = document.getElementById('task-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
}

function updateEffortLabel(val) {
    const el = document.getElementById('effort-val-display');
    if (el) {
        const labels = ['', 'Quick', 'Light', 'Moderate', 'Heavy', 'Intense'];
        el.innerText = `${labels[val]} (${val})`;
    }
}

// ─── Date/time display ───
function updateCurrentDateTime() {
    const now = new Date();
    const dateOptions = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };
    const timeOptions = { hour: '2-digit', minute: '2-digit' };
    const dateStr = now.toLocaleDateString('en-US', dateOptions);
    const timeStr = now.toLocaleTimeString('en-US', timeOptions);
    const el = document.getElementById('current-date');
    if (el) el.textContent = `${dateStr} · ${timeStr}`;
}

// ─── Dashboard data ───
async function refreshData() {
    try {
        const response = await fetch(`${API_BASE}/tasks`, {
            headers: authHeaders()
        });
        if (response.status === 401) { window.location.href = 'login.html'; return; }
        if (!response.ok) throw new Error('Network error');
        const tasks = await response.json();
        renderDashboard(tasks);
    } catch (error) {
        console.error("Error fetching data:", error);
    }
}

function renderDashboard(tasks) {
    const list = document.getElementById('task-list');
    if (!list) return;

    const now = new Date();
    const today = now.toISOString().split('T')[0];

    // Filter: Completed tasks must be from today. Pending tasks can be from anytime.
    const dashboardTasks = tasks.filter(t => {
        const isToday = t.createdAt && t.createdAt.startsWith(today);
        return isToday || t.status === 'pending';
    });

    if (dashboardTasks.length === 0) {
        list.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">📋</div>
                <p>No tasks for today</p>
                <span>Click "+ New Task" to add your first task and start tracking.</span>
            </div>`;
        updateUIComponents(0, 0, 0, 0, 0, []);
    } else {
        // Sort: Pending tasks first, then completed. Overdue pending tasks at the very top.
        const sortedTasks = dashboardTasks.sort((a, b) => {
            if (a.status !== b.status) return (a.status === 'completed') - (b.status === 'completed');

            // Both same status. If pending, check overdue.
            if (a.status === 'pending') {
                const aOverdue = a.deadline && new Date(a.deadline) < now;
                const bOverdue = b.deadline && new Date(b.deadline) < now;
                if (aOverdue !== bOverdue) return bOverdue - aOverdue;
            }
            return new Date(b.createdAt) - new Date(a.createdAt);
        });

        list.innerHTML = sortedTasks.map(t => {
            const isOverdue = t.status === 'pending' && t.deadline && new Date(t.deadline) < now;

            return `
            <div class="task-item-card ${t.status === 'completed' ? 'is-completed' : ''} ${isOverdue ? 'task-overdue' : ''}">
                <div class="task-main-info">
                    <input type="checkbox" class="custom-checkbox"
                        ${t.status === 'completed' ? 'checked' : ''}
                        onclick="toggleComplete('${t.taskId}', '${t.status}')">
                    <div class="task-text-content">
                        <span class="task-label">
                            ${t.taskName} 
                            ${isOverdue ? '<span class="overdue-badge">Overdue</span>' : ''}
                        </span>
                        <span class="task-meta-tag">
                            ${t.duration}m · Effort ${t.effortScore || 3}/5${t.deadline ? ' · Due ' + new Date(t.deadline).toLocaleString() : ''}
                        </span>
                    </div>
                </div>
                <div class="task-actions-group">
                    <button class="btn-delete-task" onclick="deleteTask('${t.taskId}')">Delete</button>
                </div>
            </div>`;
        }).join('');

        const completedCount = dashboardTasks.filter(t => t.status === 'completed').length;
        const totalMin = dashboardTasks.reduce((acc, t) => acc + parseInt(t.duration), 0);
        const completedMin = dashboardTasks.filter(t => t.status === 'completed')
            .reduce((acc, t) => acc + parseInt(t.duration), 0);
        const progress = totalMin ? Math.round((completedMin / totalMin) * 100) : 0;

        updateUIComponents(completedMin, progress, completedCount, dashboardTasks.length, totalMin, dashboardTasks);
    }
}

function updateUIComponents(currentMin, percent, compCount, totalCount, totalMinGoal, todayTasks) {
    const statMin = document.getElementById('stat-minutes');
    const statGoal = document.getElementById('stat-total-goal');
    if (statMin) statMin.innerText = currentMin;
    if (statGoal) statGoal.innerText = `${totalMinGoal} min`;

    const progressPct = document.getElementById('progress-percent');
    const progressFill = document.getElementById('dashboard-progress-fill');
    if (progressPct) progressPct.innerText = `${percent}%`;
    if (progressFill) progressFill.style.width = `${percent}%`;

    const ratio = document.getElementById('task-completion-ratio');
    if (ratio) ratio.innerText = `${compCount} / ${totalCount || 0} completed`;

    const label = document.getElementById('burnout-level');
    const badgeEl = document.querySelector('.badge');
    if (label) {
        const hrs = totalMinGoal / 60;
        let avgEffort = 0;
        if (todayTasks && todayTasks.length > 0) {
            avgEffort = todayTasks.reduce((s, t) => s + (Number(t.effortScore) || 3), 0) / todayTasks.length;
        }
        const burnoutScore = hrs * (avgEffort / 3);

        if (burnoutScore < 3) {
            label.innerText = 'LOW'; label.className = 'level-low';
            if (badgeEl) { badgeEl.innerText = 'Stable'; badgeEl.style.background = 'var(--success-bg)'; badgeEl.style.color = 'var(--success)'; }
        } else if (burnoutScore < 6) {
            label.innerText = 'MEDIUM'; label.className = 'level-med';
            if (badgeEl) { badgeEl.innerText = 'Watch Out'; badgeEl.style.background = 'var(--warning-bg)'; badgeEl.style.color = 'var(--warning)'; }
        } else {
            label.innerText = 'HIGH'; label.className = 'level-high';
            if (badgeEl) { badgeEl.innerText = 'Take a Break'; badgeEl.style.background = 'var(--danger-bg)'; badgeEl.style.color = 'var(--danger)'; }
        }
    }

    const trackMsg = document.querySelector('.on-track-msg');
    if (trackMsg) {
        if (totalCount === 0) trackMsg.innerText = "Add tasks to start tracking your daily workload.";
        else if (percent >= 100) trackMsg.innerText = "🎉 Amazing! You've completed all tasks for today!";
        else if (percent >= 75) trackMsg.innerText = "Almost there! You're doing great — just a few tasks left.";
        else if (percent >= 50) trackMsg.innerText = "Good progress! Keep going, you're past the halfway mark.";
        else trackMsg.innerText = "Focus on one task at a time to build momentum.";
    }

    const tip = document.getElementById('dynamic-insight');
    if (tip) {
        if (totalCount === 0) tip.innerText = "Start adding tasks to see personalized insights about your work patterns.";
        else if (percent >= 90) tip.innerText = "Outstanding focus today! Your work pattern is exceptionally healthy.";
        else if (percent >= 60) tip.innerText = "You're building strong momentum. Try the Pomodoro technique for your remaining tasks.";
        else {
            let highEffort = (todayTasks || []).filter(t => Number(t.effortScore) >= 4).length;
            if (highEffort >= 2) tip.innerText = "You have multiple demanding tasks today. Try spacing them with lighter tasks in between.";
            else tip.innerText = "Start with a quick win — complete an easy task first to build confidence.";
        }
    }
}

// ─── Task CRUD ───
function initTaskForm() {
    const submitBtn = document.getElementById('submit-task');
    if (!submitBtn) return;

    submitBtn.addEventListener('click', async () => {
        const nameInput = document.getElementById('task-title');
        const durationInput = document.getElementById('task-duration');
        const deadlineInput = document.getElementById('task-deadline');
        const effortInput = document.getElementById('task-effort');

        if (!nameInput.value.trim()) {
            alert("Please enter a task name.");
            return;
        }

        const taskData = {
            taskName: nameInput.value.trim(),
            duration: durationInput.value,
            deadline: deadlineInput.value || null,
            effortScore: effortInput.value
        };

        try {
            await fetch(`${API_BASE}/task`, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify(taskData)
            });

            nameInput.value = "";
            deadlineInput.value = "";
            effortInput.value = "3";
            updateEffortLabel(3);
            toggleModal(false);
            refreshData();
        } catch (err) {
            console.error('Error creating task:', err);
            alert('Failed to create task. Please try again.');
        }
    });
}

async function toggleComplete(id, currentStatus) {
    const newStatus = currentStatus === 'pending' ? 'completed' : 'pending';
    try {
        await fetch(`${API_BASE}/task/${id}`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ status: newStatus })
        });
        refreshData();
    } catch (err) {
        console.error('Error toggling task:', err);
    }
}

async function deleteTask(id) {
    if (confirm("Are you sure you want to delete this task?")) {
        try {
            await fetch(`${API_BASE}/task/${id}`, {
                method: 'DELETE',
                headers: authHeaders()
            });
            refreshData();
        } catch (err) {
            console.error('Error deleting task:', err);
        }
    }
}

// ─── Sign Out ───
function initSignOut() {
    const btn = document.getElementById('sign-out-btn');
    if (btn) {
        btn.addEventListener('click', () => {
            localStorage.removeItem('workdna-token');
            localStorage.removeItem('workdna-access-token');
            localStorage.removeItem('workdna-refresh-token');
            window.location.href = 'login.html';
        });
    }
}

// ─── Init on every page ───
document.addEventListener('DOMContentLoaded', () => {
    initDarkMode();
    initNavigation();

    // Auth check (skip for login/signup pages)
    if (!checkAuth()) return;

    // Load user profile dynamically
    loadUserProfile();
    initSignOut();

    // Dashboard-specific
    if (document.getElementById('dashboard-view')) {
        updateCurrentDateTime();
        setInterval(updateCurrentDateTime, 60000);
        initTaskForm();
        refreshData();
    }
});