// @ts-nocheck
        const STORAGE_KEY = 'memocurve_data_v1';
        const THEME_KEY = 'memocurve_theme';
        let activeStorageKey = STORAGE_KEY;
        let actionPending = false;
        let mutationVersion = 0;
        function paintIcons() {
            try { if (window.lucide) window.lucide.createIcons(); } catch (_) {}
        }

        const state = {
            stacks: [],
            cards: [],
            view: 'home', // 'home' | 'create' | 'revise'
            hubTab: 'library', // 'library' | 'progress' | 'curve' | 'settings'
            selectedStackId: null,
            revisingStackId: null,
            reviseMode: null,
            reviseQueue: [],
            reviseIndex: 0,
            flipped: false,
            retention: 0.9,
            curveRaf: null,
            forecastCardId: null,
            curveBackStackId: null,
            deletedStackIds: [],
            deletedCardIds: [],
            userTouched: false,
            dirty: false,
            syncedAt: null,
            clearedAt: null,
            pendingSeed: false,
            syncing: false
        };

        /* ---------------- Date & Independent Spaced Repetition ---------------- */
        function startOfLocalDay(input) {
            if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
                const parts = input.split('-');
                return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            }
            const d = new Date(input);
            return new Date(d.getFullYear(), d.getMonth(), d.getDate());
        }

        function todayISO() {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function offsetISO(daysAgo) {
            const d = new Date();
            d.setDate(d.getDate() - daysAgo);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function addDaysISO(iso, delta) {
            const d = startOfLocalDay(iso);
            d.setDate(d.getDate() + delta);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function daysSince(iso) {
            const base = startOfLocalDay(iso);
            const now = startOfLocalDay(new Date());
            return Math.round((now - base) / 86400000);
        }

        function evaluateCard(card, now = new Date()) {
            try {
                if (!window.FlySchedule) throw Error('Scheduler not loaded');
                const due = FlySchedule.due(card, now);
                const expired = due.getTime() <= now.getTime();
                const overdue = expired && startOfLocalDay(due).getTime() < startOfLocalDay(now).getTime();
                const status = overdue ? 'overdue' : expired ? 'due' : 'upcoming';
                return {due, status, countdown: overdue ? 'overdue' : expired ? 'due now' : 'in ' + FlySchedule.interval(due.toISOString(),now),
                    laterToday: !expired && todayISO() === localDateISO(due)};
            } catch (_) {
                // Never discard or guess a damaged review record.
                return {due:null,status:'invalid',countdown:'schedule unavailable',laterToday:false};
            }
        }
        function localDateISO(d) {
            return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
        }
        function isDue(ev) { return ev.status === 'due' || ev.status === 'overdue'; }
        function reviewScope(stackId=null) {
            return stackId?state.cards.filter(c=>c.stackId===stackId):state.cards;
        }
        function reviewStats(stackId=null,mode='due',now=new Date()){
            return FlySchedule.reviewPlan(reviewScope(stackId),now,state.retention,mode);
        }

        /* ---------------- Storage ---------------- */
        function seedSampleData() {
            const s1 = 'stk_cog';
            const s2 = 'stk_sys';
            state.stacks = [
                { id: s1, name: 'cognitive science', createdAt: offsetISO(10) },
                { id: s2, name: 'system design', createdAt: offsetISO(8) }
            ];
            state.cards = [
                {
                    id: 'crd_1',
                    stackId: s1,
                    question: 'What is the spacing effect?',
                    answer: 'Memory retention improves when reviews are spaced across increasing intervals rather than crammed.',
                    creationDate: offsetISO(1),
                    completedMilestones: [],
                    history: []
                },
                {
                    id: 'crd_2',
                    stackId: s1,
                    question: 'What is active recall?',
                    answer: 'Retrieving information from memory without cues, strengthening neural pathways.',
                    creationDate: offsetISO(4),
                    completedMilestones: [1],
                    history: [{ milestone: 1, completedAt: offsetISO(3) }]
                },
                {
                    id: 'crd_3',
                    stackId: s2,
                    question: 'Latency vs. throughput?',
                    answer: 'Latency is time per request; throughput is completed requests per unit of time.',
                    creationDate: offsetISO(7),
                    completedMilestones: [1, 3],
                    history: [{ milestone: 1, completedAt: offsetISO(6) }, { milestone: 3, completedAt: offsetISO(4) }]
                },
                {
                    id: 'crd_4',
                    stackId: s2,
                    question: 'What does a CDN do?',
                    answer: 'Caches static content at edge locations closer to users to reduce round-trip time.',
                    creationDate: offsetISO(0),
                    completedMilestones: [],
                    history: []
                }
            ];
            state.userTouched = false;
            state.dirty = false;
            state.pendingSeed = false;
            state.deletedStackIds = [];
            state.deletedCardIds = [];
            state.clearedAt = null;
            saveData({ silent: true });
            refreshVisible();
        }

        function loadData() {
            try {
                const raw = localStorage.getItem(activeStorageKey);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    state.stacks = (Array.isArray(parsed.stacks) ? parsed.stacks : []).filter(s => s && safeId(s.id));
                    state.cards = (Array.isArray(parsed.cards) ? parsed.cards : []).filter(c => c && safeId(c.id) && safeId(c.stackId));
                    state.deletedStackIds = (Array.isArray(parsed.deletedStackIds) ? parsed.deletedStackIds : []).filter(t => t && safeId(t.id));
                    state.deletedCardIds = (Array.isArray(parsed.deletedCardIds) ? parsed.deletedCardIds : []).filter(t => t && safeId(t.id));
                    state.retention = Number(parsed.retentionTarget) === 0.95 ? 0.95 : 0.9;
                    state.userTouched = Boolean(parsed.userTouched);
                    state.dirty = Boolean(parsed.dirty);
                    state.syncedAt = parsed.syncedAt || null;
                    state.clearedAt = parsed.clearedAt || null;
                    state.pendingSeed = false;
                    return;
                }
            } catch (err) {
                console.error('Storage read error:', err);
            }
            state.stacks = [];
            state.cards = [];
            state.deletedStackIds = [];
            state.deletedCardIds = [];
            state.retention = 0.9;
            state.forecastCardId = null;
            state.userTouched = false;
            state.dirty = false;
            state.syncedAt = null;
            state.clearedAt = null;
            state.pendingSeed = true;
        }

        function saveData(opts) {
            state.storageError = false;
            try {
                if ((!opts?.silent || opts?.mergeLocal) && window.FlySchedule) {
                    const raw = localStorage.getItem(activeStorageKey);
                    if (raw) {
                        const remote = JSON.parse(raw);
                        if (remote && Array.isArray(remote.stacks) && Array.isArray(remote.cards) && remote.userTouched) {
                            const merged = mergeState(state,remote);
                            state.stacks=merged.stacks;state.cards=merged.cards;
                            state.deletedStackIds=merged.deletedStackIds;state.deletedCardIds=merged.deletedCardIds;state.clearedAt=merged.clearedAt;
                        }
                    }
                }
                localStorage.setItem(activeStorageKey, JSON.stringify({
                    stacks: state.stacks,
                    cards: state.cards,
                    retentionTarget: state.retention,
                    deletedStackIds: state.deletedStackIds,
                    deletedCardIds: state.deletedCardIds,
                    userTouched: state.userTouched,
                    dirty: state.dirty,
                    syncedAt: state.syncedAt,
                    clearedAt: state.clearedAt
                }));
            } catch (err) {
                state.storageError = true;
                console.error('Storage write error:', err);
                toast('Storage unavailable — changes may not persist', 'alert-circle');
            }
            if (!opts || !opts.silent) scheduleCloudPush();
        }

        function markTouched(entity) {
            mutationVersion++;
            const now = new Date().toISOString();
            if (entity) entity.updatedAt = now;
            state.userTouched = true;
            state.dirty = true;
            state.pendingSeed = false;
            return now;
        }

        /* ---------------- Helpers ---------------- */
        function esc(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        function safeId(id) {
            return /^[A-Za-z0-9_-]{1,80}$/.test(String(id || '')) ? String(id) : '';
        }

        function newId(prefix) {
            return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        }

        let toastTimeout = null;
        function toast(message, iconName = 'check') {
            const el = document.getElementById('toast');
            document.getElementById('toast-text').textContent = state.storageError ? 'Storage unavailable — changes may not persist' : message;
            document.getElementById('toast-icon').setAttribute('data-lucide', iconName);
            paintIcons();
            el.classList.remove('opacity-0', '-translate-y-2');
            el.classList.add('opacity-100', 'translate-y-0');
            clearTimeout(toastTimeout);
            toastTimeout = setTimeout(() => {
                el.classList.remove('opacity-100', 'translate-y-0');
                el.classList.add('opacity-0', '-translate-y-2');
            }, 2000);
        }

        let dialogCloseTimer = null;
        let hubCloseTimer = null;
        let lastDialogTrigger = null;

        function openDialog(html) {
            clearTimeout(dialogCloseTimer);
            const overlay = document.getElementById('dialog-overlay');
            const box = document.getElementById('dialog-box');
            lastDialogTrigger = document.activeElement;
            box.innerHTML = html;
            overlay.classList.remove('hidden');
            overlay.classList.add('flex');
            requestAnimationFrame(() => {
                box.classList.remove('scale-95', 'opacity-0');
                box.classList.add('scale-100', 'opacity-100');
            });
            const heading = box.querySelector('h3,label');
            if (heading) { heading.id ||= 'fly-dialog-title'; box.setAttribute('aria-labelledby', heading.id); } else box.setAttribute('aria-label','Fly dialog');
            document.querySelector('#hub-sheet').inert = true;
            document.querySelector('header').inert = true;
            document.getElementById('main-view').inert = true;
            paintIcons();
            requestAnimationFrame(() => (box.querySelector('input,textarea,button') || box).focus({preventScroll:true}));
        }

        function closeDialog() {
            clearTimeout(dialogCloseTimer);
            const overlay = document.getElementById('dialog-overlay');
            const box = document.getElementById('dialog-box');
            box.classList.remove('scale-100', 'opacity-100');
            box.classList.add('scale-95', 'opacity-0');
            dialogCloseTimer = setTimeout(() => {
                overlay.classList.add('hidden');
                overlay.classList.remove('flex');
                document.querySelector('#hub-sheet').inert = false;
                const hubOpen = !document.getElementById('hub-overlay').classList.contains('hidden');
                document.querySelector('header').inert = hubOpen;
                document.getElementById('main-view').inert = hubOpen;
                if (lastDialogTrigger && document.contains(lastDialogTrigger)) {
                    try { lastDialogTrigger.focus({ preventScroll: true }); } catch (_) {}
                }
            }, 150);
        }

        function initTheme() {
            let saved = null; try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
            if (saved === 'dark' || (!saved && matchMedia('(prefers-color-scheme: dark)').matches)) {
                document.documentElement.classList.add('dark');
            }
        }

        function toggleTheme() {
            const dark = document.documentElement.classList.toggle('dark');
            try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (_) {}
            renderHubBody();
            if (state.hubTab === 'curve') drawCurve(false);
        }

        /* ---------------- Views: Home, Create, Revise ---------------- */
        function setView(view, stackId = null) {
            state.view = view;
            if (view === 'revise' && stackId) startRevise(stackId);
            else {state.revisingStackId=null;state.reviseMode=null;}
            renderView();
            document.getElementById('main-view').scrollTop=0;
        }

        function renderView() {
            const container = document.getElementById('main-view');
            if (state.view === 'home') container.innerHTML = homeTemplate();
            else if (state.view === 'create') container.innerHTML = createTemplate();
            else if (state.view === 'revise') {
                container.innerHTML = state.reviseMode ? reviseSessionTemplate() : revisePickerTemplate();
            }
            paintIcons();
            mountHomeScene();
        }

        function homeTemplate() {
            const due = state.cards.filter(c => isDue(evaluateCard(c))).length;
            return `
                <div id="home-stage" class="relative flex-1 flex flex-col justify-center items-center gap-5 animate-glide-in w-full">
                    <canvas id="home-scene" class="absolute inset-0 w-full h-full pointer-events-none select-none" aria-hidden="true"></canvas>
                    <div class="relative z-10 text-center"><h1 class="font-display font-bold text-lg sm:text-xl">Flashcards</h1><p id="home-summary" class="mt-1 text-sm text-slate-500 dark:text-slate-400">${isPristineSeed() ? "Sample · " : ""}${due} due · ${state.stacks.length} stacks</p></div>
                    <div id="home-actions" class="relative z-10 w-full max-w-5xl mx-auto grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 md:gap-6 animate-float-gentle">
                        <button
                            type="button"
                            data-action="setView" data-arg="create"
                            class="fly-sheen w-full py-6 sm:py-8 lg:py-10 rounded-[1.75rem] bg-gradient-to-b from-slate-900 to-slate-950 dark:from-white dark:to-slate-200 text-white dark:text-slate-950 font-display font-bold text-base sm:text-lg tracking-[0.14em] sm:tracking-[0.22em] border border-slate-800/60 dark:border-white fly-card fly-card-hover hover:-translate-y-1 active:scale-[0.985] transition-all duration-300"
                        >
                            CREATE
                        </button>
                        <button
                            type="button"
                            data-action="setView" data-arg="revise"
                            class="fly-sheen w-full py-6 sm:py-8 lg:py-10 rounded-[1.75rem] bg-white/85 dark:bg-white/[0.05] backdrop-blur-md text-slate-900 dark:text-white border border-slate-200/90 dark:border-white/[0.1] font-display font-bold text-base sm:text-lg tracking-[0.14em] sm:tracking-[0.22em] fly-card fly-card-hover hover:-translate-y-1 active:scale-[0.985] transition-all duration-300"
                        >
                            REVISE
                        </button>
                    </div>
                </div>
            `;
        }

        /* ---------------- Home ambience (decorative only) ---------------- */
        let stopHomeScene = null;

        function mountHomeScene() {
            if (stopHomeScene) {
                stopHomeScene();
                stopHomeScene = null;
            }
            const stage = document.getElementById('home-stage');
            const canvas = document.getElementById('home-scene');
            const actions = document.getElementById('home-actions');
            const ctx = canvas && canvas.getContext('2d');
            if (!stage || !actions || !ctx) return;

            const still = window.matchMedia('(prefers-reduced-motion: reduce)');
            const born = performance.now();
            let raf = null;
            let W = 0, H = 0, top = 0, bottom = 0;
            let inkTone = '71, 85, 105';

            const motes = Array.from({ length: 22 }, (_, i) => ({
                x: (i * 0.618034) % 1,
                y: (i * 0.414214 + 0.13) % 1,
                r: 0.6 + (i % 3) * 0.35,
                speed: 0.004 + (i % 5) * 0.0012,
                phase: i * 1.7
            }));

            function measure() {
                const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
                W = stage.clientWidth;
                H = stage.clientHeight;
                top = actions.offsetTop;
                bottom = top + actions.offsetHeight;
                canvas.width = Math.max(1, Math.round(W * dpr));
                canvas.height = Math.max(1, Math.round(H * dpr));
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }

            const clamp01 = v => Math.max(0, Math.min(1, v));
            const ease = v => 1 - Math.pow(1 - clamp01(v), 3);

            /* Stroke a curve y = fn(u), u in [from, to], fading out at both screen edges */
            function trace(fn, from, to, rgb, alpha, width) {
                if (to <= from) return;
                const grad = ctx.createLinearGradient(0, 0, W, 0);
                grad.addColorStop(0, `rgba(${rgb}, 0)`);
                grad.addColorStop(0.18, `rgba(${rgb}, ${alpha})`);
                grad.addColorStop(0.82, `rgba(${rgb}, ${alpha})`);
                grad.addColorStop(1, `rgba(${rgb}, 0)`);
                ctx.strokeStyle = grad;
                ctx.lineWidth = width;
                ctx.beginPath();
                const steps = Math.max(2, Math.ceil((to - from) * 180));
                for (let i = 0; i <= steps; i++) {
                    const u = from + (to - from) * (i / steps);
                    if (i === 0) ctx.moveTo(u * W, fn(u));
                    else ctx.lineTo(u * W, fn(u));
                }
                ctx.stroke();
            }

            function dot(x, y, r, rgb, alpha) {
                ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
                ctx.beginPath();
                ctx.arc(x, y, r, 0, Math.PI * 2);
                ctx.fill();
            }

            function smoothstep(v) {
                const x = clamp01(v);
                return x * x * (3 - 2 * x);
            }

            /* A soft point of light with a short tail, gliding along a curve */
            function glide(fn, u, rgb, strength, floor = 0) {
                const fade = Math.sin(Math.PI * clamp01(u)) * strength;
                for (let i = 0; i < 6; i++) {
                    trace(fn, Math.max(floor, u - 0.13 + i * 0.0217), u - 0.13 + (i + 1) * 0.0217, rgb, fade * (i + 1) / 8, 1.4);
                }
                const x = u * W;
                const y = fn(u);
                const halo = ctx.createRadialGradient(x, y, 0, x, y, 12);
                halo.addColorStop(0, `rgba(${rgb}, ${fade * 0.35})`);
                halo.addColorStop(1, `rgba(${rgb}, 0)`);
                ctx.fillStyle = halo;
                ctx.fillRect(x - 12, y - 12, 24, 24);
                dot(x, y, 1.7, rgb, fade);
            }

            /* One sheet of paper as an elastic plate. It can only lift off the desk.
               Flight is the gap: the shadow detaches, the crown thins, light comes through. */
            const PC = 48;
            const PR = 14;
            const pN = PC * PR;
            const pZ = new Float32Array(pN);
            const pV = new Float32Array(pN);
            const pXY = new Float32Array(pN * 2);
            let pPrimed = false;
            let pLast = 0;

            function stepPlate(dt, time) {
                const gust = (time * 0.045 + 0.36) % 1.2;
                const gustB = (time * 0.028 + 0.74) % 1.25;
                const breathe = 0.82 + 0.18 * Math.sin(time * 0.5);
                for (let r = 0; r < PR; r++) {
                    const vrow = r / (PR - 1);
                    const row = r * PC;
                    for (let c = 0; c < PC; c++) {
                        const i = row + c;
                        const u = c / (PC - 1);
                        const hold = u < 0.045 ? 1 : u < 0.14 ? (0.14 - u) / 0.095 : 0;
                        const cL = c > 0 ? c - 1 : 0;
                        const cR = c + 1 < PC ? c + 1 : PC - 1;
                        const cLL = c > 1 ? c - 2 : 0;
                        const cRR = c + 2 < PC ? c + 2 : PC - 1;
                        const rU = r > 0 ? r - 1 : 0;
                        const rD = r + 1 < PR ? r + 1 : PR - 1;
                        const z = pZ[i];
                        const zl = pZ[row + cL];
                        const zr = pZ[row + cR];
                        const zu = pZ[rU * PC + c];
                        const zd = pZ[rD * PC + c];
                        const lap = (zl + zr + zu + zd) * 0.25 - z;
                        const bend = pZ[row + cLL] - 4 * zl + 6 * z - 4 * zr + pZ[row + cRR];
                        const du = u - gust;
                        const dub = u - gustB;
                        const cell = Math.exp(-(du * du) / 0.022);
                        const cellB = Math.exp(-(dub * dub) / 0.013);
                        const freedom = Math.pow(u, 0.75) * (0.28 + 0.72 * vrow * vrow);
                        const rest = Math.pow(u, 1.35) * vrow * 0.14;
                        const press = (cell * 1.55 * breathe + cellB * 0.9) * freedom;
                        const flutter = Math.sin(time * 6.8 + c * 0.77 + r * 0.41)
                            * Math.sin(time * 4.3 + c * 0.23 + r * 1.7)
                            * 0.03 * freedom * (0.15 + Math.max(0, z - 0.05));
                        let acc = (rest + press - z) * 3.6 + lap * 14 - bend * 1.15 + flutter;
                        acc *= 1 - hold;
                        pV[i] = (pV[i] + acc * dt) * Math.exp(-(3.8 + hold * 6) * dt);
                        if (hold > 0.98) pV[i] = 0;
                    }
                }
                for (let i = 0; i < pN; i++) {
                    pZ[i] += pV[i] * dt;
                    if (pZ[i] < 0) {
                        pZ[i] = 0;
                        if (pV[i] < 0) pV[i] *= -0.12;
                    } else if (pZ[i] > 1.35) {
                        pZ[i] = 1.35;
                        pV[i] *= 0.25;
                    }
                }
            }

            function advancePlate(now, moving) {
                const time = moving ? (now - born) / 1000 : 2.4;
                if (!pPrimed) {
                    for (let k = 0; k < 120; k++) stepPlate(1 / 48, time);
                    pPrimed = true;
                    pLast = now;
                    return;
                }
                if (!moving) return;
                const dt = Math.min(0.033, Math.max(0.001, (now - pLast) / 1000));
                pLast = now;
                stepPlate(dt * 0.5, time);
                stepPlate(dt * 0.5, time);
            }

            function drawLower(now, intro, dark, moving) {
                const room = H - bottom;
                if (room < 72) return;
                advancePlate(now, moving);
                if (intro < 0.02) return;
                const time = moving ? (now - born) / 1000 : 2.4;
                const y0 = bottom + room * 0.2;
                const y1 = H - Math.max(6, room * 0.035);
                const span = Math.max(24, y1 - y0);
                const liftAmp = Math.min(room * 0.36, Math.max(16, y0 - bottom - 12));

                for (let r = 0; r < PR; r++) {
                    const v = r / (PR - 1);
                    const depth = v * v;
                    const row = r * PC;
                    for (let c = 0; c < PC; c++) {
                        const u = c / (PC - 1);
                        const z = pZ[row + c];
                        const squeeze = 0.055 * (1 - depth);
                        let x = W * (squeeze + u * (1 - squeeze * 2));
                        x += (u - 0.5) * z * 16 * (0.3 + depth);
                        const y = y0 + span * (0.04 + 0.96 * depth) - z * liftAmp * (0.18 + 0.82 * v);
                        const o = (row + c) * 2;
                        pXY[o] = x;
                        pXY[o + 1] = y;
                    }
                }

                ctx.save();
                ctx.beginPath();
                ctx.rect(0, bottom + 1, W, Math.max(1, H - bottom - 1));
                ctx.clip();
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';

                for (let r = 0; r < PR - 1; r += 1) {
                    const v = r / (PR - 1);
                    for (let c = 0; c < PC - 1; c += 1) {
                        const i00 = r * PC + c;
                        const zc = (pZ[i00] + pZ[i00 + 1] + pZ[i00 + PC] + pZ[i00 + PC + 1]) * 0.25;
                        if (zc < 0.02) continue;
                        const u = (c + 0.5) / PC;
                        const ex = Math.sin(Math.PI * u);
                        if (ex < 0.08) continue;
                        const o = i00 * 2;
                        const o2 = (i00 + PC) * 2;
                        const drop = 6 + zc * (10 + span * 0.09);
                        const shear = (u - 0.5) * zc * 16;
                        ctx.beginPath();
                        ctx.moveTo(pXY[o] + shear, pXY[o + 1] + drop);
                        ctx.lineTo(pXY[o + 2] + shear, pXY[o + 3] + drop);
                        ctx.lineTo(pXY[o2 + 2] + shear, pXY[o2 + 3] + drop);
                        ctx.lineTo(pXY[o2] + shear, pXY[o2 + 1] + drop);
                        ctx.closePath();
                        const a = (dark ? 0.16 : 0.09) * clamp01((zc - 0.05) / 0.35) * ex * (0.4 + 0.6 * v) * intro;
                        ctx.fillStyle = `rgba(15, 23, 42, ${a})`;
                        ctx.fill();
                    }
                }

                for (let r = 0; r < PR - 1; r++) {
                    const v = r / (PR - 1);
                    for (let c = 0; c < PC - 1; c++) {
                        const i00 = r * PC + c;
                        const z00 = pZ[i00];
                        const z10 = pZ[i00 + 1];
                        const z01 = pZ[i00 + PC];
                        const z11 = pZ[i00 + PC + 1];
                        const zc = (z00 + z10 + z01 + z11) * 0.25;
                        const dzdx = (z10 + z11 - z00 - z01) * 0.5;
                        const dzdy = (z01 + z11 - z00 - z10) * 0.5;
                        const light = clamp01(0.46 + dzdx * 1.2 + dzdy * 0.22 + (zc - 0.22) * 0.18);
                        const slope = Math.min(1, Math.abs(dzdx) * 5 + Math.abs(dzdy) * 2.2);
                        const presence = Math.min(1, clamp01((zc - 0.05) / 0.2) * 0.8 + slope * 0.65);
                        const u = (c + 0.5) / PC;
                        const ex = Math.sin(Math.PI * u);
                        const ey = smoothstep((r + 0.5) / 2.2);
                        const edge = ex * (0.45 + 0.55 * ey) * presence;
                        if (edge < 0.04) continue;
                        const n = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
                        const tooth = 0.84 + (n - Math.floor(n)) * 0.26;
                        const aerial = 0.4 + 0.6 * v;
                        const sweep = Math.exp(-Math.pow((u - ((time * 0.055 + 0.15) % 1.4 - 0.2)) / 0.15, 2));
                        const spec = Math.pow(light, 4) * (0.3 + 0.7 * sweep);
                        const o = i00 * 2;
                        const o2 = (i00 + PC) * 2;
                        let alpha;
                        if (dark) alpha = (0.055 + light * 0.24 + spec * 0.19) * edge * aerial * tooth * intro;
                        else alpha = (0.028 + (1 - light) * 0.25) * edge * aerial * tooth * intro;
                        if (alpha < 0.012) continue;
                        ctx.beginPath();
                        ctx.moveTo(pXY[o], pXY[o + 1]);
                        ctx.lineTo(pXY[o + 2], pXY[o + 3]);
                        ctx.lineTo(pXY[o2 + 2], pXY[o2 + 3]);
                        ctx.lineTo(pXY[o2], pXY[o2 + 1]);
                        ctx.closePath();
                        if (dark) {
                            const gch = Math.round(158 + light * 87);
                            ctx.fillStyle = `rgba(${gch}, ${Math.min(255, gch + 15)}, ${Math.min(255, gch + 31)}, ${alpha})`;
                        } else {
                            const s = Math.round(42 + (1 - light) * 36);
                            ctx.fillStyle = `rgba(${s}, ${s + 13}, ${s + 28}, ${alpha})`;
                        }
                        ctx.fill();
                    }
                }

                // Thin reflected highlights follow the lifted edge, not a new visual object.
                const edgeRow=(PR-1)*PC;
                ctx.lineWidth=0.9;
                for(let c=0;c<PC-1;c++){
                    const i=edgeRow+c,z=(pZ[i]+pZ[i+1])*0.5;
                    const u=(c+0.5)/PC,edge=Math.sin(Math.PI*u);
                    const a=clamp01((z-.025)/.24)*edge*intro*(dark?.37:.27);
                    if(a<.015)continue;
                    ctx.strokeStyle=dark?`rgba(215,236,255,${a})`:`rgba(255,255,255,${a})`;
                    ctx.beginPath();
                    ctx.moveTo(pXY[i*2],pXY[i*2+1]);
                    ctx.lineTo(pXY[(i+1)*2],pXY[(i+1)*2+1]);
                    ctx.stroke();
                }

                let best = 0.14;
                let bi = -1;
                for (let i = 0; i < pN; i++) {
                    if (pZ[i] > best) {
                        best = pZ[i];
                        bi = i;
                    }
                }
                if (bi >= 0) {
                    const x = pXY[bi * 2];
                    const y = pXY[bi * 2 + 1];
                    const rad = 42 + best * Math.min(100, span * 0.5);
                    const g = ctx.createRadialGradient(x, y + rad * 0.4, rad * 0.05, x, y + rad * 0.55, rad);
                    const a = Math.min(0.2, 0.04 + best * 0.12) * intro;
                    if (dark) {
                        ctx.globalCompositeOperation = 'lighter';
                        g.addColorStop(0, `rgba(232, 236, 242, ${a})`);
                        g.addColorStop(0.5, `rgba(148, 163, 184, ${a * 0.28})`);
                        g.addColorStop(1, `rgba(148, 163, 184, 0)`);
                    } else {
                        g.addColorStop(0, `rgba(255, 252, 248, ${a * 0.45})`);
                        g.addColorStop(0.42, `rgba(120, 132, 150, ${a * 0.16})`);
                        g.addColorStop(1, `rgba(120, 132, 150, 0)`);
                    }
                    ctx.fillStyle = g;
                    ctx.fillRect(x - rad, y - rad * 0.15, rad * 2, rad * 1.7);
                    ctx.globalCompositeOperation = 'source-over';
                }

                ctx.restore();
            }

            function draw(now) {
                const moving = !still.matches;
                const t = moving ? (now - born) / 1000 : 0;
                const intro = moving ? ease(t / 2.4) : 1;
                const dark = document.documentElement.classList.contains('dark');
                const ink = dark ? '193, 216, 239' : '78, 105, 133';
                const accent=dark?'145, 194, 236':'91, 136, 179';
                inkTone = ink;
                ctx.clearRect(0, 0, W, H);
                ctx.lineCap = 'round';

                /* Breathing light behind the two actions */
                const breath = 0.5 + 0.5 * Math.sin(t * 0.55);
                const cy = (top + bottom) / 2;
                ctx.save();
                ctx.translate(W / 2, cy);
                ctx.scale(1, 0.55);
                const reach = Math.max(1, Math.min(W * 0.5, 560));
                const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
                glow.addColorStop(0, `rgba(${accent}, ${(dark ? 0.12 : 0.12) + breath * 0.04})`);
                glow.addColorStop(1, `rgba(${accent}, 0)`);
                ctx.fillStyle = glow;
                ctx.fillRect(-reach, -reach, reach * 2, reach * 2);
                ctx.restore();

                /* Drifting motes */
                for (const m of motes) {
                    const y = (((m.y - t * m.speed) % 1) + 1) % 1;
                    const x = m.x * W + Math.sin(t * 0.18 + m.phase) * 8;
                    const twinkle = 0.55 + 0.45 * Math.sin(t * 0.7 + m.phase);
                    dot(x, y * H, m.r, ink, (dark ? 0.3 : 0.22) * twinkle * Math.sin(Math.PI * y) * intro);
                }

                /* Upper space: two quiet flight paths */
                if (top > 64) {
                    const rise = Math.min(top * 0.34, 90);
                    const base = top * 0.66;
                    const high = u => base - Math.sin(Math.PI * u) * rise + (u - 0.5) * rise * 0.5;
                    const low = u => base + 16 - Math.sin(Math.PI * u) * rise * 0.6 - (u - 0.5) * rise * 0.35;
                    trace(high, 0, intro, accent, dark ? 0.09 : 0.07, 5);
                    trace(high, 0, intro, ink, dark ? 0.32 : 0.26, 1.1);
                    ctx.setLineDash([2, 7]);
                    trace(low, 0, intro, ink, dark ? 0.21 : 0.17, 1);
                    ctx.setLineDash([]);
                    if (moving && t > 2) glide(high, ((t - 2) % 13) / 13, accent, 0.86);
                }

                /* Lower space: a sheet lifting off the desk. Not a path, not a plane. */
                drawLower(now, intro, dark, moving);
            }

            let lastFrame = 0;
            function loop(now) {
                raf = requestAnimationFrame(loop);
                if (document.hidden || now - lastFrame < 1000 / 30) return;
                lastFrame = now;
                /* Rest while the hub covers the page */
                if (!document.getElementById('hub-overlay').classList.contains('hidden')) return;
                draw(now);
            }

            function refresh() {
                measure();
                draw(performance.now());
            }

            function sync() {
                cancelAnimationFrame(raf);
                raf = null;
                refresh();
                if (!still.matches) raf = requestAnimationFrame(loop);
            }

            const observer = window.ResizeObserver ? new ResizeObserver(refresh) : null;
            if (observer) observer.observe(stage);
            if (still.addEventListener) still.addEventListener('change', sync);
            sync();

            stopHomeScene = () => {
                cancelAnimationFrame(raf);
                if (observer) observer.disconnect();
                if (still.removeEventListener) still.removeEventListener('change', sync);
            };
        }

        function createTemplate() {
            return `
                <div class="flex-1 flex flex-col animate-glide-in w-full max-w-4xl mx-auto">
                    <button type="button" data-action="setView" data-arg="home" class="self-start inline-flex items-center gap-1.5 min-h-[44px] -mt-3 mb-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> back
                    </button>

                    <div id="create-card-box" class="flex flex-col gap-5 md:grid md:grid-cols-2 bg-white/90 dark:bg-white/[0.04] backdrop-blur-md rounded-[1.75rem] p-6 sm:p-8 border border-slate-200/80 dark:border-white/[0.08] fly-card">
                        <div class="space-y-2 min-w-0">
                            <label for="card-q" class="block text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">question</label>
                            <textarea
                                id="card-q" maxlength="20000"
                                rows="4"
                                placeholder=""
                                class="w-full bg-slate-50/80 dark:bg-black/20 border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-3.5 text-sm leading-relaxed focus:outline-none focus:border-slate-400 dark:focus:border-white/30 transition-colors resize-none md:min-h-[12rem]"
                            ></textarea>
                        </div>

                        <div class="space-y-2 min-w-0">
                            <label for="card-a" class="block text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">answer</label>
                            <textarea
                                id="card-a" maxlength="20000"
                                rows="4"
                                placeholder=""
                                class="w-full bg-slate-50/80 dark:bg-black/20 border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-3.5 text-sm leading-relaxed focus:outline-none focus:border-slate-400 dark:focus:border-white/30 transition-colors resize-none md:min-h-[12rem]"
                            ></textarea>
                        </div>

                        <button
                            type="button"
                            data-action="openSaveStackDialog"
                            class="fly-sheen w-full md:col-span-2 py-4 rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 dark:from-white dark:to-slate-200 text-white dark:text-slate-950 font-display font-bold text-sm tracking-[0.18em] fly-card hover:-translate-y-0.5 active:scale-[0.985] transition-all"
                        >
                            SAVE
                        </button>
                    </div>
                </div>
            `;
        }

        function openSaveStackDialog() {
            const q = document.getElementById('card-q')?.value.trim() || '';
            const a = document.getElementById('card-a')?.value.trim() || '';
            if (!q || !a) {
                toast('enter both question and answer', 'alert-circle');
                return;
            }

            const existing = state.stacks.map(s => {
                const id = safeId(s.id);
                if (!id) return '';
                return `
                <button type="button" data-action="saveCardToStack" data-arg="${id}" class="w-full min-h-[44px] px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200/70 dark:border-slate-700 text-sm font-medium flex items-center justify-between gap-3 text-left transition-colors">
                    <span class="min-w-0 break-words">${esc(s.name)}</span>
                    <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400 flex-shrink-0"></i>
                </button>
            `;
            }).join('');

            openDialog(`
                <div class="space-y-4">
                    <div class="flex items-center justify-between gap-3">
                        <h3 class="font-display font-bold text-sm lowercase">select stack</h3>
                        <button type="button" data-action="closeDialog" aria-label="Close dialog" class="w-11 h-11 -my-2 -mr-2 flex-shrink-0 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
                    </div>
                    <div class="space-y-2 max-h-44 overflow-y-auto no-scrollbar">${existing}</div>
                    <div class="pt-3 border-t border-slate-100 dark:border-slate-700 space-y-2">
                        <input id="new-stack-name" aria-label="New stack name" maxlength="200" type="text" placeholder="New stack name" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none">
                        <button type="button" data-action="createStackAndSave" class="w-full min-h-[44px] py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold lowercase tracking-wider">create & save</button>
                    </div>
                </div>
            `);
        }

        function createStackAndSave() {
            if (actionPending) return;
            const name = document.getElementById('new-stack-name')?.value.trim().toLowerCase() || '';
            if (!name) {
                toast('enter a stack name', 'alert-circle');
                return;
            }
            const existing = state.stacks.find(s => s.name.toLowerCase() === name);
            if (existing) { saveCardToStack(existing.id); return; }
            const stack = { id: newId('stk_'), name, createdAt: todayISO() };
            markTouched(stack);
            state.stacks.push(stack);
            saveCardToStack(stack.id);
        }

        function saveCardToStack(stackId) {
            if (actionPending || !state.stacks.some(s => s.id === stackId)) return;
            const q = document.getElementById('card-q')?.value.trim() || '';
            const a = document.getElementById('card-a')?.value.trim() || '';
            if (!q || !a) return;

            actionPending = true;
            const owner = activeStorageKey;
            const card = {
                id: newId('crd_'),
                stackId,
                question: q,
                answer: a,
                creationDate: todayISO(),
                completedMilestones: [],
                history: [],
                ...(window.FlySchedule ? {srs:FlySchedule.newSchedule(new Date())} : {})
            };
            markTouched(card);
            state.cards.unshift(card);
            saveData();
            closeDialog();

            const box = document.getElementById('create-card-box');
            if (box) box.classList.add('animate-fly-away');
            setTimeout(() => {
                actionPending = false;
                if (owner !== activeStorageKey) return;
                toast('saved');
                if (state.view === 'create') renderView();
            }, 300);
        }

        function revisePickerTemplate() {
            const all=reviewStats();
            const rows = state.stacks.map(stk => {
                const id = safeId(stk.id);
                if (!id) return '';
                const dueCount = state.cards.filter(c => c.stackId === stk.id && ['due', 'overdue'].includes(evaluateCard(c).status)).length;
                return `
                    <button type="button" data-action="setView" data-arg="revise" data-stack="${id}" class="w-full min-w-0 bg-white dark:bg-slate-800 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-700/80 fly-card flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-all">
                        <span class="font-display font-semibold text-sm min-w-0 break-words">${esc(stk.name)}</span>
                        <span class="text-xs flex-shrink-0 ${dueCount > 0 ? 'font-bold text-slate-900 dark:text-white' : 'text-slate-400'}">${dueCount} due</span>
                    </button>
                `;
            }).join('');

            return `
                <div class="flex-1 flex flex-col animate-glide-in w-full max-w-5xl mx-auto">
                    <button type="button" data-action="setView" data-arg="home" class="self-start inline-flex items-center gap-1.5 min-h-[44px] -mt-3 mb-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> back
                    </button>
                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 mb-4">
                        <button type="button" data-action="startAllDue" class="w-full min-h-[44px] p-4 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold flex items-center justify-between gap-2">
                            <span>Review all due</span><span>${all.due}</span>
                        </button>
                        <button type="button" data-action="startCoverage" class="w-full min-h-[44px] p-4 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold flex items-center justify-between gap-2">
                            <span>Full coverage</span><span>${all.coverageRemaining} left</span>
                        </button>
                    </div>
                    <p class="text-xs text-slate-600 dark:text-slate-300 mb-4">All cards not graded today. Early grades update due dates.</p>
                    ${all.invalid?`<p class="text-xs text-red-500 mb-2">${all.invalid} cards have invalid schedules; check your backup.</p>`:''}
                    <h2 class="font-display font-bold text-base lowercase mb-4">select stack</h2>
                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">${rows || '<p class="text-xs text-slate-400">no stacks yet</p>'}</div>
                </div>
            `;
        }

        function startRevise(stackId=null,mode='due') {
            state.view='revise';
            state.revisingStackId=stackId;
            state.reviseMode=mode;
            state.reviseQueue=reviewStats(stackId,mode).queue;
            state.reviseIndex=0;
            state.flipped=false;
        }

        function startReviewPass(mode,stackId=null){
            startRevise(stackId,mode);
            renderView();
            document.getElementById('main-view').scrollTop=0;
        }

        function reviseSessionTemplate() {
            if (state.reviseIndex >= state.reviseQueue.length) {
                const now = new Date();
                const stats=reviewStats(state.revisingStackId,'due',now);
                const pending=reviewScope(state.revisingStackId).map(c=>evaluateCard(c,now)).filter(e=>e.due).sort((a,b)=>a.due-b.due)[0];
                const nextText=pending?(isDue(pending)?'More cards due.':'Next review '+pending.countdown+'.'):'No cards scheduled.';
                const hasDue=stats.due>0;
                return `
                    <div class="flex-1 flex flex-col justify-center items-center text-center gap-4 animate-glide-in w-full">
                        <div class="w-12 h-12 rounded-full bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center">
                            <i data-lucide="check" class="w-5 h-5"></i>
                        </div>
                        <p class="font-display font-bold text-base lowercase">session complete</p>
                        <p class="text-xs text-slate-500 dark:text-slate-400">${stats.today}/${stats.total} graded today · ${stats.ungraded} ungraded · ${stats.weak} need practice</p>
                        <p class="text-xs text-slate-500 dark:text-slate-400">${esc(nextText)}</p>
                        ${stats.invalid?`<p class="text-xs text-red-500">${stats.invalid} invalid schedules; check your backup.</p>`:''}
                        ${hasDue?`<button type="button" data-action="continueDue" class="min-h-[44px] px-5 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-semibold">Review due cards</button>`:''}
                        ${stats.coverageRemaining?`<button type="button" data-action="startCoverage" class="min-h-[44px] px-5 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-semibold">Full coverage</button>`:''}
                        <button type="button" data-action="setView" data-arg="home" class="min-h-[44px] min-w-[120px] px-7 py-3 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold lowercase tracking-wider">done</button>
                    </div>
                `;
            }

            const card = state.cards.find(c=>c.id===state.reviseQueue[state.reviseIndex]?.id);
            if (!card) {state.reviseIndex++;return reviseSessionTemplate();}
            const ev = evaluateCard(card);
            let outcomes=null; const previewAt=new Date();
            try {outcomes=FlySchedule.preview(card,previewAt,state.retention);} catch (_) {}
            const left = state.reviseQueue.length - state.reviseIndex;

            return `
                <div class="revise-layout flex-1 flex flex-col w-full max-w-4xl mx-auto min-h-0">
                    <div class="revise-topbar flex items-center justify-between gap-3 text-xs text-slate-400 mb-5">
                        <button type="button" data-action="setView" data-arg="revise" class="inline-flex items-center justify-center gap-1 min-h-[44px] -my-3 px-1 hover:text-slate-900 dark:hover:text-white">
                            <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> stacks
                        </button>
                        <span class="flex-shrink-0">${left} left · ${state.reviseMode==="coverage"?"coverage":ev.countdown}</span>
                    </div>

                    <div id="revise-card" role="button" tabindex="0" aria-label="Flashcard: ${esc(card.question)}" aria-pressed="false" data-action="toggleFlip" class="revise-card perspective-1200 w-full h-80 my-auto cursor-pointer animate-glide-in rounded-3xl">
                        <div id="revise-card-inner" class="relative w-full h-full transform-style-3d ${state.flipped ? 'rotate-y-180' : ''}">
                            <div class="revise-face absolute inset-0 backface-hidden overflow-hidden bg-white dark:bg-slate-800 rounded-3xl p-7 border border-slate-200/80 dark:border-slate-700/80 fly-card flex flex-col justify-between gap-3">
                                <span class="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400 flex-shrink-0">question</span>
                                <p class="font-display font-semibold text-xl text-center leading-snug my-auto min-h-0 overflow-y-auto break-words w-full no-scrollbar">${esc(card.question)}</p>
                                <span class="text-[11px] text-slate-400 text-center flex-shrink-0">Show answer</span>
                            </div>
                            <div aria-hidden="true" class="revise-face absolute inset-0 backface-hidden rotate-y-180 overflow-hidden bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-3xl p-7 fly-card flex flex-col justify-between gap-3">
                                <span class="text-[10px] font-semibold uppercase tracking-[0.2em] opacity-60 flex-shrink-0">answer</span>
                                <p class="text-base text-center leading-relaxed my-auto min-h-0 overflow-y-auto break-words w-full no-scrollbar">${esc(card.answer)}</p>
                                <span class="text-[11px] opacity-60 text-center flex-shrink-0">Show question</span>
                            </div>
                        </div>
                    </div>

                    <div class="revise-mark-btn mt-4 w-full space-y-2">
                        <p id="review-rating-hint" class="text-xs text-center text-slate-500 dark:text-slate-400">Recall first.</p>
                        <div id="review-grades" role="group" aria-label="Rate recall" class="revise-grades grid grid-cols-2 sm:grid-cols-4 gap-2">
                            ${[{n:1,title:'Again',label:'Incorrect or missed'},{n:2,title:'Hard',label:'Correct with effort'},{n:3,title:'Good',label:'Correct'},{n:4,title:'Easy',label:'Effortless'}].map(g=>`
                                <button type="button" data-action="rateReview" data-arg="${g.n}" data-ready="${outcomes?1:0}" ${state.flipped&&outcomes?'':'disabled'} aria-label="${g.title}: ${g.label}${outcomes?', next '+FlySchedule.interval(outcomes[g.n].due,previewAt):''}" class="review-grade min-h-[54px] py-2 px-2 rounded-xl text-xs font-semibold border border-slate-200/80 dark:border-slate-700/80 ${g.n===3?'bg-slate-900 text-white dark:bg-white dark:text-slate-900':'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'} disabled:opacity-50">
                                    <span class="block text-sm">${g.title}</span><span class="block text-[11px] font-medium opacity-75 mt-0.5">${outcomes?FlySchedule.interval(outcomes[g.n].due,previewAt):'—'}</span>
                                </button>`).join('')}
                        </div>
                        <p class="text-[11px] text-center text-slate-500 dark:text-slate-400">Again: incorrect · Hard: correct with effort · Good: correct · Easy: effortless</p>
                    </div>
                </div>
            `;
        }

        function toggleFlip() {
            state.flipped = !state.flipped;
            const inner = document.getElementById('revise-card-inner');
            if (inner) inner.classList.toggle('rotate-y-180', state.flipped);
            const card = state.reviseQueue[state.reviseIndex]; const el = document.getElementById('revise-card');
            if (el && card) { el.setAttribute('aria-pressed',String(state.flipped)); el.setAttribute('aria-label',(state.flipped ? 'Answer: ' + card.answer : 'Question: ' + card.question) + '. Activate to flip.'); }
            if (inner) { inner.children[0].setAttribute('aria-hidden', String(state.flipped)); inner.children[1].setAttribute('aria-hidden',String(!state.flipped)); }
            const hint = document.getElementById('review-rating-hint');
            if (hint) hint.textContent = state.flipped ? 'Rate first recall.' : 'Recall first.';
            document.querySelectorAll('#review-grades button').forEach(b=>{b.disabled=!state.flipped || b.dataset.ready!=='1' || !window.FlySchedule;});

        }

        function rateReview(value) {
            const grade = Number(value);
            const card = state.cards.find(c => c.id === state.reviseQueue[state.reviseIndex]?.id);
            if (!card || actionPending || !state.flipped || ![1,2,3,4].includes(grade)) return;
            const now = new Date();
            try {
                const disk = JSON.parse(localStorage.getItem(activeStorageKey)||'null');
                const latest = disk?.cards?.find(c=>c.id===card.id);
                if (!latest || JSON.stringify(latest.srs||null)!==JSON.stringify(card.srs||null)) {
                    toast('Data changed in another tab. Refresh to review.','alert-circle');
                    return;
                }
            } catch (_) { toast('Storage unavailable. Back up before continuing.','alert-circle'); return; }
            const info=FlySchedule.reviewInfo(card,now,state.retention);
            if(info.invalid || (state.reviseMode==='coverage'?info.reviewedToday:!info.due)){
                toast(info.invalid?'Schedule unavailable':state.reviseMode==='coverage'?'Already graded today':'Card is not due yet','alert-circle');
                state.reviseIndex++;state.flipped=false;renderView();return;
            }
            const owner = activeStorageKey, index = state.reviseIndex, stack = state.revisingStackId, queue=state.reviseQueue, mode=state.reviseMode;
            let result;
            try {result = FlySchedule.rate(card,grade,now,state.retention);}
            catch (err) {toast('Could not schedule review: ' + err.message,'alert-circle');return;}
            // Persist the rating immediately; animation is only visual.
            actionPending = true;
            card.srs = result;
            markTouched(card);
            saveData();
            document.querySelectorAll('#review-grades button').forEach(b=>b.disabled=true);
            const el = document.getElementById('revise-card');
            if (el) el.classList.add('animate-fly-away');
            const next = FlySchedule.interval(result.card.due, now);
            setTimeout(() => {
                actionPending = false;
                if (owner !== activeStorageKey || state.view !== 'revise' || state.revisingStackId !== stack || state.reviseQueue!==queue || state.reviseMode!==mode || state.reviseIndex !== index) return;
                state.reviseIndex += 1;
                state.flipped = false;
                toast('Next review in ' + next);
                renderView();
            }, window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:290);
        }

        /* ---------------- fly hub Drawer ---------------- */
        let lastHubTrigger = null;

        function openHub(tab = 'library') {
            clearTimeout(hubCloseTimer);
            state.hubTab = tab;
            state.selectedStackId = null;
            const overlay = document.getElementById('hub-overlay');
            const sheet = document.getElementById('hub-sheet');
            lastHubTrigger = document.activeElement;
            overlay.classList.remove('hidden');
            overlay.classList.add('flex');
            requestAnimationFrame(() => {
                sheet.classList.remove('translate-y-5', 'opacity-0');
                sheet.classList.add('translate-y-0', 'opacity-100');
            });
            document.querySelector('header').inert = true;
            document.getElementById('main-view').inert = true;
            switchHubTab(tab);
            requestAnimationFrame(() => sheet.querySelector('button').focus({preventScroll:true}));
        }

        function closeHub() {
            clearTimeout(hubCloseTimer);
            stopCurvePlayback();
            const overlay = document.getElementById('hub-overlay');
            const sheet = document.getElementById('hub-sheet');
            sheet.classList.remove('translate-y-0', 'opacity-100');
            sheet.classList.add('translate-y-5', 'opacity-0');
            hubCloseTimer = setTimeout(() => {
                overlay.classList.add('hidden');
                overlay.classList.remove('flex');
                document.querySelector('header').inert = false;
                document.getElementById('main-view').inert = false;
                refreshVisible();
                if (lastHubTrigger && document.contains(lastHubTrigger)) {
                    try { lastHubTrigger.focus({ preventScroll: true }); } catch (_) {}
                }
            }, 200);
        }

        function switchHubTab(tab) {
            const previousTab = state.hubTab;
            const nestedTrigger = document.getElementById("hub-body")?.contains(document.activeElement);
            if (state.hubTab === "curve") stopCurvePlayback();
            state.hubTab = tab;
            if(tab!=="curve")state.curveBackStackId=null;
            const parent = tab === "curve" ? "progress" : tab === "account" ? "settings" : tab;
            document.getElementById("hub-body")?.setAttribute("aria-labelledby","hub-tab-"+parent);
            if (tab !== 'library') state.selectedStackId = null;

            document.querySelectorAll('.hub-tab').forEach(btn => {
                const active = btn.getAttribute('data-hub-tab') === parent;
                btn.setAttribute('aria-selected', active ? 'true' : 'false');
                btn.tabIndex = active ? 0 : -1;
                btn.className = active
                    ? 'hub-tab text-xs font-semibold py-2 px-2 sm:px-4 rounded-xl lowercase transition-colors bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'hub-tab text-xs font-medium py-2 px-2 sm:px-4 rounded-xl lowercase transition-colors text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800';
            });

            renderHubBody();
            resetHubScroll();
            if(nestedTrigger){
                const dest=(tab==="curve"||tab==="account")?document.querySelector("[data-hub-back]"):
                    document.querySelector('[data-hub-open="'+previousTab+'"]')||document.getElementById("hub-tab-"+parent);
                dest?.focus({preventScroll:true});
            }
        }

        function hubBackHTML(parent,label){
            return `<button type="button" data-hub-back data-action="switchHubTab" data-arg="${parent}" aria-label="Back to ${label.toLowerCase()}" class="inline-flex items-center gap-1.5 min-h-[44px] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white mb-2"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>${label}</button>`;
        }

        function resetHubScroll() {
            const body = document.getElementById('hub-body');
            if (body) body.scrollTop = 0;
        }

        function renderHubBody() {
            const body = document.getElementById('hub-body');
            if (!body) return;

            if (state.hubTab === 'library') {
                body.innerHTML = state.selectedStackId ? hubStackDetailHTML(state.selectedStackId) : hubStacksHTML();
            } else if (state.hubTab === 'progress') {
                body.innerHTML = hubProgressHTML();
            } else if (state.hubTab === 'curve') {
                body.innerHTML = (state.curveBackStackId?`<button type="button" data-hub-back data-action="returnCurveToLibrary" aria-label="Back to library" class="inline-flex items-center gap-1.5 min-h-[44px] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white mb-2"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>Library</button>`:hubBackHTML("progress","Progress"))+hubCurveHTML();
                const curveCanvas = document.getElementById("curve-canvas");
                requestAnimationFrame(() => { if (curveCanvas === document.getElementById("curve-canvas") && state.hubTab === "curve") drawCurve(); });
            } else if (state.hubTab === 'account') {
                body.innerHTML = hubBackHTML("settings","Settings")+hubAccountHTML();
            } else {
                body.innerHTML = hubSettingsHTML();
            }
            paintIcons();
        }

        function hubStacksHTML() {
            if (!state.stacks.length) {
                return '<p class="text-xs text-slate-400 text-center py-10 lowercase">no stacks</p>';
            }
            return `
                <label for="fly-library-search" class="sr-only">Search stacks</label><input id="fly-library-search" type="search" placeholder="Search stacks" class="w-full mb-3 rounded-xl px-4 py-3 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"><p id="fly-no-results" class="hidden text-xs text-slate-500 mb-3">No matching stacks.</p><div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
                    ${state.stacks.map(stk => {
                        const cards = state.cards.filter(c => c.stackId === stk.id);
                        const overdue = cards.filter(c => evaluateCard(c).status === 'overdue').length;
                        const due = cards.filter(c => evaluateCard(c).status === 'due').length;
                        let meta = `${cards.length}`;
                        if (overdue > 0) meta = `${overdue} overdue`;
                        else if (due > 0) meta = `${due} due`;

                        return `
                            <div data-stack-name="${esc(stk.name)}" class="w-full min-w-0 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 flex items-center hover:border-slate-400 transition-colors">
                                <button type="button" data-action="selectStack" data-arg="${safeId(stk.id)}" class="flex-1 self-stretch min-w-0 rounded-2xl p-4 pr-1 flex items-center justify-between gap-3 text-left">
                                    <span class="font-display font-semibold text-sm min-w-0 break-words">${esc(stk.name)}</span>
                                    <span class="text-xs text-slate-500 flex items-center gap-1.5 flex-shrink-0">
                                        <span>${meta}</span>
                                        <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>
                                    </span>
                                </button>
                                <button type="button" data-action="openDeleteStackDialog" data-arg="${safeId(stk.id)}" aria-label="Delete stack ${esc(stk.name)}" title="Delete stack" class="w-11 h-11 mr-1 flex-shrink-0 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-red-500 transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                            </div>
                        `;
                    }).join('')}
                </div>
            `;
        }

        function hubStackDetailHTML(stackId) {
            const stk = state.stacks.find(s => s.id === stackId);
            const cards = state.cards.filter(c => c.stackId === stackId);
            return `
                <div class="space-y-3">
                    <button type="button" data-action="selectStack" class="inline-flex items-center gap-1.5 min-h-[44px] text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5 flex-shrink-0"></i> <span class="break-words text-left">${esc(stk ? stk.name : 'library')}</span>
                    </button>
                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    ${cards.map(card => {
                        const ev = evaluateCard(card);
                        const color = ev.status === 'overdue'
                            ? 'text-red-500'
                            : (ev.status === 'due' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400');

                        return `
                            <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] space-y-2 shadow-sm min-w-0">
                                <div class="flex items-center justify-between gap-2">
                                    <span class="text-xs font-medium ${color}" title="${ev.due?esc(ev.due.toLocaleString()):''}">${ev.countdown}</span>
                                    <div class="flex items-center gap-1 flex-shrink-0 -my-3 -mr-2">
                                        <button type="button" data-action="openEditDialog" data-arg="${safeId(card.id)}" aria-label="Edit card" class="w-11 h-11 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                                        <button type="button" data-action="deleteCard" data-arg="${safeId(card.id)}" aria-label="Delete card" class="w-11 h-11 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-red-500 transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                                    </div>
                                </div>
                                <p class="text-sm font-medium break-words">${esc(card.question)}</p>
                                <p class="text-xs text-slate-500 dark:text-slate-400 break-words">${esc(card.answer)}</p>
                                ${card.srs?.card?.state===2 ? `<button type="button" data-action="viewCardCurve" data-arg="${safeId(card.id)}" class="min-h-[44px] text-xs font-medium underline text-slate-600 dark:text-slate-300">Recall forecast</button>` : ''}
                            </div>
                        `;
                    }).join('')}
                    </div>
                </div>
            `;
        }

        function openEditDialog(cardId) {
            const card = state.cards.find(c => c.id === cardId);
            if (!card) return;
            openDialog(`
                <div class="space-y-3">
                    <h3 class="font-display font-bold text-sm lowercase">edit card</h3>
                    <textarea id="edit-q" aria-label="Question" maxlength="20000" rows="3" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-sm">${esc(card.question)}</textarea>
                    <textarea id="edit-a" aria-label="Answer" maxlength="20000" rows="3" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-sm">${esc(card.answer)}</textarea>
                    <div class="flex justify-end gap-2">
                        <button type="button" data-action="closeDialog" class="min-h-[44px] px-4 py-2 rounded-xl text-xs bg-slate-100 dark:bg-slate-700 lowercase">cancel</button>
                        <button type="button" data-action="saveEdit" data-arg="${safeId(card.id)}" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white dark:bg-white dark:text-slate-900 lowercase">save</button>
                    </div>
                </div>
            `);
        }

        function saveEdit(cardId) {
            const card = state.cards.find(c => c.id === cardId);
            if (!card) return;
            const q = document.getElementById('edit-q')?.value.trim() || '';
            const a = document.getElementById('edit-a')?.value.trim() || '';
            if (!q || !a) { toast('enter both question and answer', 'alert-circle'); return; }
            card.question = q;
            card.answer = a;
            markTouched(card);
            saveData();
            closeDialog();
            renderHubBody();
            toast('updated');
        }

        function deleteCard(cardId) {
            if (!state.cards.some(c => c.id === cardId)) return;
            openDialog(`<h3 class="font-display font-bold text-base">Delete card?</h3><p class="my-3 text-sm text-slate-500">Deletes the card and review history.</p><div class="flex justify-end gap-2"><button type="button" data-action="closeDialog" class="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-700">Cancel</button><button type="button" data-action="confirmDeleteCard" data-arg="${safeId(cardId)}" class="min-h-[44px] px-4 rounded-xl bg-red-600 text-white">Delete</button></div>`);
        }
        function confirmDeleteCard(cardId) {
            if (!state.cards.some(c => c.id === cardId)) return;
            markTouched();
            state.deletedCardIds.push({ id: cardId, at: new Date().toISOString() });
            state.cards = state.cards.filter(c => c.id !== cardId);
            saveData();
            renderHubBody();
            closeDialog();
            toast('deleted', 'trash-2');
        }

        function openDeleteStackDialog(stackId) {
            const stk = state.stacks.find(s => s.id === stackId);
            if (!stk) return;
            const count = state.cards.filter(c => c.stackId === stackId).length;
            const detail = count === 0
                ? ''
                : `Deletes ${count} ${count === 1 ? 'card' : 'cards'} and review history.`;
            openDialog(`
                <div class="space-y-5">
                    <div class="space-y-2">
                        <h3 class="font-display font-bold text-base">Delete stack</h3>
                        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                            Delete “${esc(stk.name)}”? ${detail} Cannot be undone.
                        </p>
                    </div>
                    <div class="flex justify-end gap-2 flex-wrap">
                        <button type="button" data-action="closeDialog" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.12] transition-colors">Cancel</button>
                        <button type="button" data-action="deleteStack" data-arg="${safeId(stk.id)}" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors">Delete</button>
                    </div>
                </div>
            `);
        }

        function deleteStack(stackId) {
            if (!state.stacks.some(s => s.id === stackId)) return; // ignore double taps
            const now = markTouched();
            state.deletedStackIds.push({ id: stackId, at: now });
            state.cards.filter(c => c.stackId === stackId).forEach(c => {
                state.deletedCardIds.push({ id: c.id, at: now });
            });
            state.stacks = state.stacks.filter(s => s.id !== stackId);
            state.cards = state.cards.filter(c => c.stackId !== stackId); // review history lives on each card
            if (state.selectedStackId === stackId) state.selectedStackId = null;
            if (state.revisingStackId === stackId) {
                state.revisingStackId = null; state.reviseMode = null;
                state.reviseQueue = [];
                state.reviseIndex = 0;
                state.flipped = false;
            }
            saveData();
            closeDialog();
            renderHubBody();
            toast('stack deleted', 'trash-2');
        }

        function hubProgressHTML() {
            const now=new Date(),s=reviewStats(null,'due',now);
            let dueNow=0,overdue=0,later=0;
            for(const c of state.cards){
                const ev=evaluateCard(c,now);
                if(ev.status==='due')dueNow++;
                if(ev.status==='overdue')overdue++;
                if(ev.laterToday)later++;
            }
            return `
                <div class="grid grid-cols-2 gap-3 sm:gap-4">
                    ${[['Due',dueNow+overdue],['Later today',later],['Ungraded',s.ungraded],['Need practice',s.weak]].map(([label,count])=>`
                        <div class="bg-white dark:bg-slate-800 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-700/80">
                            <p class="font-display font-bold text-3xl">${count}</p>
                            <p class="text-xs text-slate-500 mt-1" ${label==='Need practice'?'title="Again/Hard (latest or first today), or learning."':''}>${label}</p>
                            ${label==='Due'&&overdue?`<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">${overdue} overdue</p>`:''}
                        </div>`).join('')}
                    <div class="col-span-2 bg-white dark:bg-slate-800 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
                        <p class="text-sm font-semibold">Coverage</p>
                        <p class="text-xs text-slate-600 dark:text-slate-300">${s.valid-s.ungraded}/${s.total} overall · ${s.today}/${s.total} today</p>
                        ${s.today?`<p class="text-xs text-slate-600 dark:text-slate-300">${s.todayCorrect}/${s.today} correct on first recall today</p>`:''}
                        ${s.invalid?`<p class="text-xs text-red-500">${s.invalid} invalid schedules; not counted as graded.</p>`:''}
                    </div>
                    ${s.spacedCount?`
                    <div class="col-span-2 bg-white dark:bg-slate-800 rounded-2xl p-5 border border-slate-200/80 dark:border-slate-700/80">
                        <p class="text-sm font-semibold" title="Latest spaced attempt per card">Latest spaced recall</p>
                        <p class="text-xs text-slate-500 dark:text-slate-400 mt-2">${s.spacedCorrect}/${s.spacedCount} correct · ${Math.round(s.spacedPredicted*100/s.spacedCount)}% predicted · ${s.spacedCount}/${s.total} tested</p>
                    </div>`:''}
                    <button type="button" data-hub-open="curve" data-action="switchHubTab" data-arg="curve" class="col-span-2 w-full min-h-[44px] px-4 py-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-sm font-medium flex items-center justify-between gap-2 text-left">Recall curve<i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i></button>
                </div>
            `;
        }

        function personalForecastHTML() {
            const eligible=state.cards.filter(c=>c.srs?.card?.state===2 && window.FlySchedule?.validSrs(c.srs));
            if(!eligible.length)return '';
            const card=eligible.find(c=>c.id===state.forecastCardId)||eligible[0];
            state.forecastCardId=card.id;
            let f=null;try{f=FlySchedule.forecast(card,new Date(),state.retention);}catch(_){}
            if(!f)return '';
            const x=t=>34+t*270,y=p=>13+(1-p)*105;
            const path=f.points.map(([t,p],i)=>(i?'L':'M')+x(t).toFixed(2)+' '+y(p).toFixed(2)).join(' ');
            const dueX=x(f.dueDays/f.horizon).toFixed(2);
            const nowX=x(f.elapsed/f.horizon).toFixed(2);
            return `
                <section class="bg-white dark:bg-slate-800 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-700/80 space-y-3">
                    <label for="fly-forecast-card" class="block text-sm font-semibold">Personal recall forecast</label>
                    <select id="fly-forecast-card" class="w-full min-h-[44px] text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-xl px-2">
                        ${eligible.map(c=>`<option value="${safeId(c.id)}" ${card.id===c.id?'selected':''}>${esc(c.question.slice(0,100))}</option>`).join('')}
                    </select>
                    <div class="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <div><strong class="block text-xl text-slate-900 dark:text-white">${Math.round(f.predicted*100)}%</strong>Estimated recall now</div>
                        <div><strong class="block text-sm text-slate-900 dark:text-white">${esc(new Date(f.due).toLocaleString())}</strong>Scheduled review</div>
                    </div>
                    <svg viewBox="0 0 320 144" class="w-full" role="img" aria-label="Estimated recall probability from the last review to the end of the forecast. The solid vertical marker shows now, the dashed vertical marker shows the scheduled review, and the dotted horizontal line shows the current target.">
                        ${[0,.25,.5,.75,1].map(r=>`<path d="M34 ${y(r)} H304" stroke="currentColor" opacity=".16" fill="none"/><text x="29" y="${y(r)+3}" text-anchor="end" font-size="9" fill="currentColor">${Math.round(r*100)}%</text>`).join('')}
                        <path d="M34 ${y(state.retention)} H304" stroke="currentColor" stroke-dasharray="2 4" opacity=".7" fill="none"/>
                        <path d="${path}" stroke="#0d9488" stroke-width="2.5" fill="none"/>
                        <path d="M${dueX} 13 V118" stroke="#E05A5A" stroke-dasharray="4 3" fill="none"/>
                        <path d="M${nowX} 13 V118" stroke="#64748B" stroke-width="1.5" fill="none"/>
                        <g font-size="9" fill="currentColor" opacity=".7"><text x="34" y="134">Day 0</text><text x="304" y="134" text-anchor="end">Day ${Number(f.horizon.toFixed(1))}</text></g>
                    </svg>
                    <p class="text-[11px] text-slate-500 dark:text-slate-400">Vertical: solid = now, dashed = due. Dotted: ${Math.round(state.retention*100)}% target. Estimates only.</p>
                </section>`;
        }

        function hubCurveHTML() {
            const target = curvePlayer.target ?? state.retention;
            const horizon = curvePlayer.horizon;
            const forecast=personalForecastHTML();
            return `
                <div class="space-y-3">
                    ${forecast?`<div id="fly-personal-forecast">${forecast}</div>`:''}
                    <section aria-labelledby="curve-title" class="bg-white dark:bg-slate-800 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-700/80 space-y-3">
                        <div>
                            <h2 id="curve-title" class="text-sm font-semibold text-slate-900 dark:text-slate-100">Forgetting curve</h2>
                            <p class="text-xs text-slate-600 dark:text-slate-300 mt-1">FSRS-6 simulation</p>
                        </div>
                        <div class="grid grid-cols-2 gap-2 text-xs">
                            <label for="curve-target" class="font-medium">Recall target
                                <select id="curve-target" title="Simulation only; actual review dates stay unchanged." aria-description="Simulation only; actual review dates stay unchanged." class="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 mt-1">
                                    <option value="0.9" ${target===0.9?'selected':''}>90%</option>
                                    <option value="0.95" ${target===0.95?'selected':''}>95%</option>
                                </select>
                            </label>
                            <label for="curve-horizon" class="font-medium">Time span
                                <select id="curve-horizon" class="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 mt-1">
                                    ${[7,30,90,365].map(d=>`<option value="${d}" ${d===horizon?'selected':''}>${d} days</option>`).join('')}
                                </select>
                            </label>
                        </div>
                            <div class="flex flex-wrap items-center gap-2">
                                <button id="curve-play" type="button" aria-label="Play animation" data-action="toggleCurvePlayback" class="min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-slate-900 text-white dark:bg-white dark:text-slate-900">Play</button>
                                <button type="button" data-action="restartCurve" class="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200">Restart</button>
                                <div class="inline-flex items-center gap-2"><label for="curve-speed" class="text-xs text-slate-600 dark:text-slate-300">Speed</label>
                                <select id="curve-speed" class="min-h-[44px] px-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs" aria-label="Animation speed">
                                    <option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option>
                                </select></div>
                            </div>
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
                            <span class="inline-flex items-center gap-1.5"><span aria-hidden="true" style="width:24px;border-top:2px dashed #dc5757"></span> No review</span>
                            <span class="inline-flex items-center gap-1.5"><span aria-hidden="true" style="width:24px;border-top:3px solid #0d9488"></span> Spaced reviews</span>
                            <span class="inline-flex items-center gap-1.5"><span aria-hidden="true" style="width:24px;border-top:2px dotted #64748b"></span> Target</span>
                        </div>
                        <div class="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-2"><strong id="curve-review-value" class="block text-xl text-slate-900 dark:text-white">—</strong>With reviews</div>
                            <div class="rounded-xl border border-slate-200 dark:border-slate-700 p-2"><strong id="curve-no-review-value" class="block text-xl text-slate-900 dark:text-white">—</strong>Without reviews</div>
                        </div>
                        <div class="flex items-center justify-between gap-2">
                            <p class="text-xs font-medium text-slate-600 dark:text-slate-300">Estimated recall</p>
                            <output id="curve-status" aria-live="off" for="curve-timeline" class="text-xs text-slate-600 dark:text-slate-300"></output>
                        </div>
                        <div class="w-full" style="height:clamp(175px,24dvh,220px)">
                            <canvas id="curve-canvas" role="img" aria-label="FSRS-6 predicted recall probability over elapsed days, comparing successful scheduled reviews with no review. A dotted horizontal line shows the selected recall target. Dots mark completed simulated reviews." class="w-full h-full block"></canvas>
                        </div>
                        <div class="space-y-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                            <label for="curve-timeline" class="text-xs font-medium">Timeline</label>
                            <input id="curve-timeline" type="range" min="0" max="1000" step="1" value="1000" aria-label="Explore review timeline" class="w-full min-h-[44px]" style="accent-color:#0d9488">
                            <p id="curve-review-days" class="text-xs text-slate-600 dark:text-slate-300"></p>
                        </div>
                        <details class="text-[11px] text-slate-500 dark:text-slate-400">
                            <summary class="cursor-pointer font-medium min-h-[44px] flex items-center">Model &amp; evidence</summary>
                            <p class="leading-relaxed">After learning, each review is Good. FSRS models 100% recall after successful reviews. Real elapsed days; estimates only.</p>
                            <p class="mt-2 leading-relaxed"><a class="underline" href="https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm/0eb4a73e143e81ab9b1fea6c6f8e431762902956" target="_blank" rel="noopener noreferrer">FSRS model</a> · <a class="underline" href="https://pubmed.ncbi.nlm.nih.gov/19076480/" target="_blank" rel="noopener noreferrer">Spacing (Cepeda et al., 2008)</a> · <a class="underline" href="https://pubmed.ncbi.nlm.nih.gov/16507066/" target="_blank" rel="noopener noreferrer">Retrieval practice (Roediger &amp; Karpicke, 2006)</a></p>
                        </details>
                    </section>
                </div>
            `;
        }

        function hubAccountHTML() {
            const auth = window.flyAuth || { phase: 'loading' };
            if (auth.phase === 'loading') {
                return `
                    <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] shadow-sm">
                        <p class="text-xs text-slate-400 lowercase">Loading…</p>
                    </div>
                `;
            }
            if (auth.phase === 'signed_out') {
                return `
                    <div class="space-y-3">
                        <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] shadow-sm space-y-3">
                            <label for="fly-username" class="block text-sm font-medium">Username${auth.localOnly?" · local only":""}</label>
                            <input id="fly-username" type="text" maxlength="20" autocomplete="username" ${auth.localOnly?'title="Study data stays in this browser; no cloud sync." aria-description="Study data stays in this browser; no cloud sync."':''} class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none">
                            <p class="fly-username-error text-xs text-red-500 min-h-[1rem]"></p>
                        </div>
                        <button type="button" data-action="flySignInGoogle" class="fly-sheen w-full min-h-[44px] py-3.5 rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 dark:from-white dark:to-slate-200 text-white dark:text-slate-950 font-display font-bold text-xs tracking-[0.14em]">sign in with Google</button>
                    </div>
                `;
            }
            if (auth.phase === 'needs_username') {
                return `
                    <div class="space-y-3">
                        <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] shadow-sm space-y-3">
                            <label for="fly-username" class="block text-sm font-medium">Username${auth.localOnly?" · local only":""}</label>
                            <input id="fly-username" type="text" maxlength="20" autocomplete="username" ${auth.localOnly?'title="Study data stays in this browser; no cloud sync." aria-description="Study data stays in this browser; no cloud sync."':''} class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none">
                            <p class="fly-username-error text-xs text-red-500 min-h-[1rem]"></p>
                            <button type="button" data-action="flySubmitUsername" class="w-full min-h-[44px] py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold lowercase tracking-wider">continue</button>
                        </div>
                        <button type="button" data-action="flySignOut" class="w-full min-h-[44px] py-3.5 rounded-2xl border border-slate-200/80 dark:border-white/[0.07] text-xs font-semibold lowercase">sign out</button>
                    </div>
                `;
            }
            const name = auth.username ? '@' + auth.username : '';
            const email = auth.email || '';
            return `
                <div class="space-y-3">
                    <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] shadow-sm space-y-1">
                        <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">signed in</p>
                        <p class="font-display font-semibold text-sm">${esc(name)}</p>
                        <p class="text-xs text-slate-500 dark:text-slate-400 break-all">${esc(email)}</p>
                        <p class="text-xs text-slate-500 dark:text-slate-400 pt-2 leading-relaxed">${auth.localOnly ? "Local data · Back up in Settings." : state.dirty ? "Sync pending." : "Syncs when connected."}</p>
                    </div>
                    <button type="button" data-action="flySignOut" class="w-full min-h-[44px] py-3.5 rounded-2xl border border-slate-200/80 dark:border-white/[0.07] text-xs font-semibold lowercase">sign out</button>
                </div>
            `;
        }


        function hubSettingsHTML() {
            const dark=document.documentElement.classList.contains('dark');
            const auth=window.flyAuth||{phase:'loading'};
            const accountStatus=auth.phase==='ready'?(auth.username?'@'+esc(auth.username):'Signed in'):auth.phase==='needs_username'?'Set username':auth.phase==='loading'?'…':'Sign in';
            return `
                <div class="space-y-3">
                    <button type="button" data-hub-open="account" data-action="switchHubTab" data-arg="account" class="w-full min-h-[44px] px-4 py-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-sm font-medium flex items-center justify-between gap-3 text-left">
                        <span>Account</span><span class="flex items-center justify-end gap-2 min-w-0 text-xs text-slate-500"><span class="truncate">${accountStatus}</span><i data-lucide="chevron-right" class="w-4 h-4 flex-shrink-0"></i></span>
                    </button>
                    <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] space-y-3">
                        <div class="space-y-2">
                            <label for="fly-retention" class="text-sm font-medium">Recall target</label>
                            <select id="fly-retention" title="Future reviews only; existing due dates unchanged." aria-description="Future reviews only; existing due dates unchanged." class="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs">
                                <option value="0.9" ${state.retention===0.9?'selected':''}>90% · Recommended</option>
                                <option value="0.95" ${state.retention===0.95?'selected':''}>95% · Higher workload</option>
                            </select>
                        </div>
                        <div class="pt-3 border-t border-slate-200/80 dark:border-slate-700 flex items-center justify-between">
                            <span class="text-sm font-medium lowercase">dark mode</span>
                            <button type="button" data-action="toggleTheme" aria-pressed="${dark}" class="min-w-[64px] min-h-[44px] px-3.5 py-1.5 rounded-full bg-slate-100 dark:bg-white/[0.08] text-xs font-semibold lowercase transition-colors">${dark?'on':'off'}</button>
                        </div>
                    </div>
                    <div class="bg-white/90 dark:bg-white/[0.04] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] space-y-2">
                        <p class="text-sm font-medium">Backups</p>
                        <button type="button" data-action="downloadBackup" class="w-full min-h-[44px] py-2.5 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-semibold">Download study backup</button>
                        <label class="block text-center w-full min-h-[44px] py-2.5 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-semibold cursor-pointer">Import study backup<input id="fly-import-backup" type="file" accept=".json,application/json" class="sr-only"></label>
                    </div>
                    <button type="button" data-action="openResetConfirmDialog" class="w-full py-3.5 rounded-2xl border border-red-200/80 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors">
                        Reset Data
                    </button>
                </div>
            `;
        }

        function downloadBackup() {
            const blob = new Blob([JSON.stringify({version:2, exportedAt:new Date().toISOString(), retentionTarget:state.retention, stacks:state.stacks,cards:state.cards},null,2)], {type:'application/json'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = 'fly-backup-' + todayISO() + '.json';
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        async function importBackup(input) {
            const file = input.files?.[0];
            input.value = '';
            if (!file) return;
            const owner = activeStorageKey;
            try {
                if (file.size > 50 * 1024 * 1024) throw Error('file too large');
                const data = JSON.parse(await file.text());
                if (owner !== activeStorageKey) return;
                const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && Number.isFinite(Date.parse(value));
                const validText = (value,max) => typeof value === 'string' && value.trim() && value.length <= max;
                if (![1,2].includes(data?.version) || !Array.isArray(data.stacks) || !Array.isArray(data.cards)) throw Error('invalid backup format');
                if (data.stacks.length > 10000 || data.cards.length > 50000) throw Error('backup too large');
                const seenStacks = new Set(), seenCards = new Set();
                for (const st of data.stacks) {
                    if (!st || typeof st.id !== 'string' || !safeId(st.id) || seenStacks.has(st.id) || !validText(st.name,200) || !validDate(st.createdAt)) throw Error('invalid stack');
                    seenStacks.add(st.id);
                }
                for (const card of data.cards) {
                    if (!card || typeof card.id !== 'string' || !safeId(card.id) || seenCards.has(card.id) || !seenStacks.has(card.stackId) ||
                        !validText(card.question,20000) || !validText(card.answer,20000) || !validDate(card.creationDate) ||
                        !Array.isArray(card.completedMilestones) || !card.completedMilestones.every(n=>Number.isInteger(n)&&n>0) ||
                        !Array.isArray(card.history) || !card.history.every(h=>h && Number.isInteger(h.milestone)&&h.milestone>0&&validDate(h.completedAt)) || (card.srs!=null && (!window.FlySchedule||!FlySchedule.validSrs(card.srs)))) throw Error('invalid card');
                    seenCards.add(card.id);
                }
                const oldStacks = new Set(state.stacks.map(x=>x.id)), oldCards = new Set(state.cards.map(x=>x.id));
                const stacks = data.stacks.filter(x=>!oldStacks.has(x.id));
                const cards = data.cards.filter(x=>!oldCards.has(x.id));
                if (!stacks.length && !cards.length) { toast('No new cards or stacks'); return; }
                const stamp = markTouched();
                state.stacks.push(...stacks.map(st=>({id:st.id,name:st.name,createdAt:st.createdAt,updatedAt:stamp})));
                state.cards.push(...cards.map(c=>({id:c.id,stackId:c.stackId,question:c.question,answer:c.answer,creationDate:c.creationDate,completedMilestones:c.completedMilestones,history:c.history.map(h=>({milestone:h.milestone,completedAt:h.completedAt})),...(c.srs ? {srs:JSON.parse(JSON.stringify(c.srs))} : {}),updatedAt:stamp})));
                saveData(); refreshVisible(); toast('Imported ' + cards.length + ' cards and ' + stacks.length + ' stacks');
            } catch (_) { toast('Invalid backup — nothing imported','alert-circle'); }
        }

        function openResetConfirmDialog() {
            openDialog(`
                <div class="space-y-5">
                    <div class="space-y-2">
                        <h3 class="font-display font-bold text-base">Reset Data</h3>
                        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            Permanently deletes all stacks, cards and review history.
                        </p>
                    </div>
                    <div class="flex justify-end gap-2 flex-wrap">
                        <button type="button" data-action="closeDialog" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.12] transition-colors">Cancel</button>
                        <button type="button" data-action="confirmResetData" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors">Reset Data</button>
                    </div>
                </div>
            `);
        }

        function confirmResetData() {
            const now = markTouched();
            state.stacks.forEach(stk => state.deletedStackIds.push({ id: stk.id, at: now }));
            state.cards.forEach(card => state.deletedCardIds.push({ id: card.id, at: now }));
            state.clearedAt = now;
            state.stacks = [];
            state.cards = [];
            state.userTouched = true;
            state.dirty = true;
            state.pendingSeed = false;
            state.selectedStackId = null;
            state.revisingStackId = null; state.reviseMode = null;
            state.reviseQueue = [];
            state.reviseIndex = 0;
            state.flipped = false;
            saveData();
            closeDialog();
            renderHubBody();
            toast('data reset', 'trash-2');
            refreshVisible();
        }

        /* ---------------- Forgetting Curve Canvas ---------------- */

        const curvePlayer = { progress: 1, speed: 1, target: null, horizon: 30, playing: false, last: null, render: null, canvas: null, simulation: null };

        // A purely illustrative card, never written to the user's deck. Use the same
        // pinned FSRS-6 engine and learning options as the real scheduler.
        function buildCurveSimulation(target, horizon) {
            const dayMs = 86400000;
            let example={srs:FlySchedule.newSchedule(new Date('2027-01-01T00:00:00Z'))};
            for(let i=0;i<10 && example.srs.card.state!==2;i++)
                example.srs=FlySchedule.rate(example,3,new Date(example.srs.card.due),target);
            if(example.srs.card.state!==2) throw Error('Simulation did not complete learning');
            const origin=Date.parse(example.srs.card.last_review);
            const initialStability=example.srs.card.stability;
            const segments=[{day:0,stability:initialStability}];
            while(segments.length<1000){
                const day=(Date.parse(example.srs.card.due)-origin)/dayMs;
                if(day>horizon || day<=segments[segments.length-1].day)break;
                example.srs=FlySchedule.rate(example,3,new Date(example.srs.card.due),target);
                segments.push({day,stability:example.srs.card.stability});
            }
            const recall=(elapsed,stability)=>FlySchedule.curveProbability(stability,elapsed,target);
            const noReview=day=>recall(day,initialStability);
            const withReview=day=>{
                const segment=segments.findLast(s=>s.day<=day+1e-9)||segments[0];
                return recall(day-segment.day,segment.stability);
            };
            return {segments,recall,noReview,withReview,horizon,target};
        }

        function curveIsVisible() {
            return state.hubTab === 'curve' && !document.getElementById('hub-overlay')?.classList.contains('hidden')
                && curvePlayer.canvas === document.getElementById('curve-canvas');
        }

        function curveDay(progress) { return curvePlayer.horizon * progress; }

        function updateCurveControls() {
            const range = document.getElementById('curve-timeline');
            const status = document.getElementById('curve-status');
            const button = document.getElementById('curve-play');
            if (!range || !status || !button || !curvePlayer.simulation) return;
            const day = curveDay(curvePlayer.progress);
            const sim = curvePlayer.simulation;
            const reviews = sim.segments.filter(m => m.day > 0 && m.day <= day + 1e-9).length;
            const label = 'Day ' + Number(day.toFixed(1)) + ' · ' + reviews + (reviews === 1 ? ' review' : ' reviews');
            const withPct=Math.round(sim.withReview(day)*100)+'%';
            const withoutPct=Math.round(sim.noReview(day)*100)+'%';
            range.value = String(Math.round(curvePlayer.progress * 1000));
            range.setAttribute('aria-valuetext', label + ', ' + withPct + ' with reviews, ' + withoutPct + ' without reviews');
            if (status.textContent !== label) status.textContent = label;
            document.getElementById('curve-review-value').textContent=withPct;
            document.getElementById('curve-no-review-value').textContent=withoutPct;
            button.textContent = curvePlayer.playing ? 'Pause' : 'Play';
            button.setAttribute('aria-label', curvePlayer.playing ? 'Pause animation' : 'Play animation');
        }

        function stopCurvePlayback() {
            if (state.curveRaf !== null) cancelAnimationFrame(state.curveRaf);
            state.curveRaf = null;
            curvePlayer.playing = false;
            curvePlayer.last = null;
            updateCurveControls();
        }

        function paintCurveProgress() {
            if (!curveIsVisible() || !curvePlayer.render) return;
            curvePlayer.render(curvePlayer.progress);
            updateCurveControls();
        }

        function startCurvePlayback(restart = false) {
            if (!curveIsVisible() || !curvePlayer.render) return;
            stopCurvePlayback();
            if (restart || curvePlayer.progress >= 1) curvePlayer.progress = 0;
            curvePlayer.playing = true;
            paintCurveProgress();
            function step(ts) {
                if (!curvePlayer.playing || !curveIsVisible() || document.hidden) {
                    stopCurvePlayback();
                    return;
                }
                if (curvePlayer.last === null) curvePlayer.last = ts;
                const delta = ts - curvePlayer.last;
                if (delta >= 15) {
                    curvePlayer.last = ts;
                    curvePlayer.progress = Math.min(1, curvePlayer.progress + Math.min(delta, 150) * curvePlayer.speed / 7000);
                    paintCurveProgress();
                }
                if (curvePlayer.progress >= 1) stopCurvePlayback();
                else state.curveRaf = requestAnimationFrame(step);
            }
            state.curveRaf = requestAnimationFrame(step);
        }

        function toggleCurvePlayback() {
            if (curvePlayer.playing) stopCurvePlayback();
            else startCurvePlayback();
        }


        function drawCurve() {
            const canvas = document.getElementById('curve-canvas');
            if (!canvas || state.hubTab !== 'curve') return;
            const rect = canvas.getBoundingClientRect();
            if (rect.width < 1 || rect.height < 1) return;
            const wasPlaying = curvePlayer.playing;
            stopCurvePlayback();
            curvePlayer.canvas = canvas;
            const target = curvePlayer.target ?? state.retention;
            const horizon = curvePlayer.horizon;
            const sim = buildCurveSimulation(target,horizon);
            curvePlayer.simulation = sim;
            const days=sim.segments.slice(1).map(s=>Number(s.day.toFixed(1)));
            document.getElementById('curve-review-days').textContent=days.length?'Review days: '+days.join(', '):'No reviews due.';
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.max(1, Math.round(rect.width * dpr));
            canvas.height = Math.max(1, Math.round(rect.height * dpr));
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.scale(dpr, dpr);
            const W=rect.width,H=rect.height,padL=37,padR=18,padT=13,padB=35;
            const plotW=W-padL-padR,plotH=H-padT-padB;
            const px=day=>padL+day/horizon*plotW;
            const py=recall=>padT+plotH*(1-recall);
            const dark=document.documentElement.classList.contains('dark');
            const ink=dark?'#5eead4':'#0f766e',red=dark?'#fca5a5':'#dc2626';
            const muted=dark?'#cbd5e1':'#475569',grid=dark?'#475569':'#e2e8f0';
            function line(points,color,width,dashes=[]){
                ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineJoin='round';ctx.lineCap='round';ctx.setLineDash(dashes);
                ctx.beginPath();points.forEach(([d,r],i)=>i?ctx.lineTo(px(d),py(r)):ctx.moveTo(px(d),py(r)));ctx.stroke();ctx.restore();
            }
            function samples(start,end,fn) {
                const n=Math.max(1,Math.ceil((end-start)/horizon*plotW*1.4));
                return Array.from({length:n+1},(_,i)=>{const d=start+(end-start)*i/n;return [d,fn(d)];});
            }
            function dot(d,r,color,size=3.5){
                ctx.fillStyle=color;ctx.beginPath();ctx.arc(px(d),py(r),size,0,Math.PI*2);ctx.fill();
            }
            curvePlayer.render = progress => {
                const day=progress*horizon;
                ctx.clearRect(0,0,W,H);
                ctx.font='11px Inter, sans-serif';ctx.textAlign='right';ctx.fillStyle=muted;
                for(const r of [0,.25,.5,.75,1]){
                    line([[0,r],[horizon,r]],grid,1);
                    ctx.fillText(Math.round(r*100)+'%',padL-5,py(r)+3);
                }
                const ticks=horizon===7?[0,2,4,7]:horizon===30?[0,10,20,30]:horizon===90?[0,30,60,90]:[0,90,180,270,365];
                ctx.textAlign='center';
                ticks.forEach(d=>{line([[d,0],[d,1]],grid,.6);ctx.fillStyle=muted;ctx.fillText(String(d),px(d),H-19);});
                ctx.fillText('Elapsed days',px(horizon/2),H-4);
                line([[0,target],[horizon,target]],muted,1,[2,4]);
                line(samples(0,day,sim.noReview),red,2,[5,4]);
                const path=[];
                for(let i=0;i<sim.segments.length;i++){
                    const s=sim.segments[i],next=sim.segments[i+1];
                    if(s.day>day)break;
                    const end=Math.min(day,next?.day??horizon);
                    const points=samples(s.day,end,d=>sim.recall(d-s.day,s.stability));
                    path.push(...points);
                    if(next&&next.day<=day)path.push([next.day,1]);
                }
                line(path,ink,2.6);
                sim.segments.slice(1).filter(s=>s.day<=day).forEach(s=>dot(s.day,1,ink));
                if(progress<1){line([[day,0],[day,1]],muted,.9,[3,3]);}
                dot(day,sim.noReview(day),red);dot(day,sim.withReview(day),ink);
            };
            const speed=document.getElementById('curve-speed');
            if(speed)speed.value=String(curvePlayer.speed);
            paintCurveProgress();
            if(wasPlaying&&curvePlayer.progress<1)startCurvePlayback();
        }


        const OWNER_KEY = 'memocurve_owner_v1';
        const STASH_PREFIX = 'memocurve_stash_v1:';
        let pushTimer = null;
        let askedUsername = false;

        function isPristineSeed() {
            if (state.userTouched) return false;
            if (state.stacks.length !== 2 || state.cards.length !== 4) return false;
            const stacks = state.stacks.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
            if (stacks[0].id !== 'stk_cog' || stacks[0].name !== 'cognitive science') return false;
            if (stacks[1].id !== 'stk_sys' || stacks[1].name !== 'system design') return false;
            const byId = {};
            state.cards.forEach(c => { byId[c.id] = c; });
            const spec = {
                crd_1: { ms: '', h: 0, q: 'What is the spacing effect?' },
                crd_2: { ms: '1', h: 1, q: 'What is active recall?' },
                crd_3: { ms: '1,3', h: 2, q: 'Latency vs. throughput?' },
                crd_4: { ms: '', h: 0, q: 'What does a CDN do?' }
            };
            return Object.keys(spec).every(id => {
                const c = byId[id];
                if (!c || c.question !== spec[id].q) return false;
                const ms = (c.completedMilestones || []).join(',');
                const h = (c.history || []).length;
                return ms === spec[id].ms && h === spec[id].h;
            });
        }

        function hasRealLocal() {
            if (state.pendingSeed) return false;
            if (isPristineSeed()) return false;
            if (state.userTouched) return true;
            return state.stacks.length > 0 || state.cards.length > 0;
        }

        function authReady() {
            const auth = window.flyAuth;
            return auth && !auth.localOnly && (auth.phase === 'ready' || auth.phase === 'needs_username') && auth.userId;
        }

        function scheduleCloudPush() {
            if (!state.userTouched) return;
            if (!hasRealLocal() && !state.clearedAt) return;
            if (!authReady()) return;
            state.dirty = true;
            clearTimeout(pushTimer);
            pushTimer = setTimeout(() => { void pushNow(); }, 450);
        }

        function currentPayload() {
            return {
                stacks: state.stacks,
                cards: state.cards,
                deletedStackIds: state.deletedStackIds,
                deletedCardIds: state.deletedCardIds,
                clearedAt: state.clearedAt,
                userTouched: true,
                updatedAt: new Date().toISOString()
            };
        }

        async function pushNow() {
            if (!authReady() || !state.userTouched) return;
            if (state.syncing) {
                clearTimeout(pushTimer);
                pushTimer = setTimeout(() => { void pushNow(); }, 700);
                return;
            }
            state.syncing = true;
            const owner = activeStorageKey, version = mutationVersion;
            try {
                const res = await window.flyAuth.push(currentPayload());
                if (owner !== activeStorageKey) return;
                if (version !== mutationVersion) { scheduleCloudPush(); return; }
                if (res && res.ok) {
                    if (res.payload) adoptRemote(res.payload);
                    else {
                        state.dirty = false;
                        state.syncedAt = res.updatedAt || null;
                        saveData({ silent: true });
                    }
                }
            } catch (err) {
                console.error('sync failed', err);
            } finally {
                if (owner === activeStorageKey) state.syncing = false;
            }
        }

        function refreshVisible() {
            if (state.view === 'revise' && !state.reviseMode) renderView();
            const summary = document.getElementById('home-summary');
            if (summary) summary.textContent = (isPristineSeed() ? 'Sample · ' : '') + state.cards.filter(c => isDue(evaluateCard(c))).length + ' due · ' + state.stacks.length + ' stacks';
            const hub = document.getElementById('hub-overlay');
            if (hub && !hub.classList.contains('hidden') && !hub.contains(document.activeElement?.closest('input,textarea'))) renderHubBody();
        }

        function adoptRemote(remote) {
            state.stacks = Array.isArray(remote.stacks) ? remote.stacks : [];
            state.cards = Array.isArray(remote.cards) ? remote.cards : [];
            state.deletedStackIds = Array.isArray(remote.deletedStackIds) ? remote.deletedStackIds : [];
            state.deletedCardIds = Array.isArray(remote.deletedCardIds) ? remote.deletedCardIds : [];
            state.clearedAt = remote.clearedAt || null;
            state.userTouched = Boolean(remote.userTouched);
            state.dirty = false;
            state.pendingSeed = false;
            state.syncedAt = remote.updatedAt || null;
            saveData({ silent: true });
            refreshVisible();
        }

        function tombMap(list) {
            const m = new Map();
            for (const t of list || []) {
                if (!t || !t.id) continue;
                const prev = m.get(t.id);
                if (!prev || (t.at || '') > prev) m.set(t.id, t.at || '');
            }
            return m;
        }

        function mergeItems(localItems, remoteItems, tombs, clearedAt) {
            const map = new Map();
            for (const item of [...(remoteItems || []), ...(localItems || [])]) {
                if (!item || !item.id) continue;
                const at = item.updatedAt || item.createdAt || item.creationDate || '';
                if (clearedAt && (!at || at <= clearedAt)) continue;
                const tomb = tombs.get(item.id);
                if (tomb && (!at || at <= tomb)) continue;
                const prev = map.get(item.id);
                const prevAt = prev ? (prev.updatedAt || prev.createdAt || prev.creationDate || '') : null;
                if (!prev) map.set(item.id,item);
                else {
                    const newer = at >= prevAt ? item : prev;
                    const older = newer===item ? prev : item;
                    if (window.FlySchedule && (older.srs||newer.srs)) {
                        const mergedSrs=FlySchedule.merge(older.srs,newer.srs);
                        map.set(item.id,{...newer,...(mergedSrs?{srs:mergedSrs}:{})});
                    } else map.set(item.id,newer);
                }
            }
            return [...map.values()];
        }

        function mergeState(local, remote) {
            const clearedAt = [local.clearedAt, remote.clearedAt].filter(Boolean).sort().pop() || null;
            const tombsStacks = tombMap([...(local.deletedStackIds || []), ...(remote.deletedStackIds || [])]);
            const tombsCards = tombMap([...(local.deletedCardIds || []), ...(remote.deletedCardIds || [])]);
            const stacks = mergeItems(local.stacks, remote.stacks, tombsStacks, clearedAt);
            const aliveStacks = new Set(stacks.map(stk => stk.id));
            const cards = mergeItems(local.cards, remote.cards, tombsCards, clearedAt).filter(card => {
                if (aliveStacks.has(card.stackId)) return true;
                const tomb = tombsStacks.get(card.stackId);
                const at = card.updatedAt || card.createdAt || '';
                return !(tomb && (!at || at <= tomb));
            }).filter(card => aliveStacks.has(card.stackId));
            return {
                stacks,
                cards,
                deletedStackIds: [...tombsStacks].map(([id, at]) => ({ id, at })),
                deletedCardIds: [...tombsCards].map(([id, at]) => ({ id, at })),
                clearedAt,
                userTouched: true
            };
        }

        async function reconcile() {
            if (!authReady() || state.syncing) return;
            state.syncing = true;
            const owner = activeStorageKey;
            let version = mutationVersion;
            try {
                const remote = await window.flyAuth.pull();
                if (owner !== activeStorageKey) return;
                const remoteTouched = Boolean(remote && remote.userTouched);
                const localReal = hasRealLocal();
                if (!remoteTouched) {
                    if (localReal) {
                        state.userTouched = true;
                        version = mutationVersion;
                        const res = await window.flyAuth.push(currentPayload());
                        if (owner !== activeStorageKey) return;
                        if (version !== mutationVersion) { scheduleCloudPush(); return; }
                        if (res && res.ok) {
                            if (res.payload) adoptRemote(res.payload);
                            else {
                                state.dirty = false;
                                state.syncedAt = res.updatedAt || null;
                                saveData({ silent: true });
                            }
                        }
                    } else if (state.pendingSeed) {
                        seedSampleData();
                    }
                    return;
                }
                if (!localReal) {
                    adoptRemote(remote);
                    return;
                }
                if (!state.dirty && state.syncedAt && remote.updatedAt && remote.updatedAt <= state.syncedAt) return;
                if (!state.dirty && remote.updatedAt && (!state.syncedAt || remote.updatedAt > state.syncedAt)) {
                    adoptRemote(remote);
                    return;
                }
                const merged = mergeState(state, remote);
                state.stacks = merged.stacks;
                state.cards = merged.cards;
                state.deletedStackIds = merged.deletedStackIds;
                state.deletedCardIds = merged.deletedCardIds;
                state.clearedAt = merged.clearedAt;
                state.userTouched = true;
                state.pendingSeed = false;
                state.dirty = true;
                saveData({ silent: true });
                version = mutationVersion;
                const res = await window.flyAuth.push(currentPayload());
                if (owner !== activeStorageKey) return;
                if (version !== mutationVersion) { scheduleCloudPush(); return; }
                if (res && res.ok) {
                    if (res.payload) adoptRemote(res.payload);
                    else {
                        state.dirty = false;
                        state.syncedAt = res.updatedAt || null;
                        saveData({ silent: true });
                        refreshVisible();
                    }
                }
            } catch (err) {
                console.error('sync failed', err);
            } finally {
                if (owner === activeStorageKey) state.syncing = false;
            }
        }

        // Migrate the former shared data slot once; use separate storage per account.
        function migrateLegacyStorage() {
            try {
                const owner = localStorage.getItem(OWNER_KEY);
                const raw = localStorage.getItem(STORAGE_KEY);
                if (owner && raw) { localStorage.setItem(STASH_PREFIX + owner, raw); localStorage.removeItem(STORAGE_KEY); }
                localStorage.removeItem(OWNER_KEY);
            } catch (_) { toast('Could not isolate stored data', 'alert-circle'); }
        }
        function switchAccount(userId) {
            const next = userId ? STASH_PREFIX + userId : STORAGE_KEY;
            if (next === activeStorageKey) return;
            clearTimeout(pushTimer);
            try {
                if (userId && activeStorageKey === STORAGE_KEY && !localStorage.getItem(next) && hasRealLocal()) {
                    const raw = localStorage.getItem(STORAGE_KEY);
                    if (raw) { localStorage.setItem(next, raw); localStorage.removeItem(STORAGE_KEY); }
                }
            } catch (_) { toast('Storage unavailable — account data not moved', 'alert-circle'); }
            activeStorageKey = next;
            mutationVersion++;
            state.syncing = false;
            if (!document.getElementById('dialog-overlay').classList.contains('hidden')) closeDialog();
            state.selectedStackId = null; state.curveBackStackId=null; state.revisingStackId = null; state.reviseMode = null;
            state.reviseQueue = []; state.reviseIndex = 0; state.flipped = false;
            loadData();
            if (state.pendingSeed && (window.flyAuth?.localOnly || !userId)) seedSampleData();
            setView('home');
            refreshVisible();
        }
        function onSignedIn(userId) { switchAccount(userId); void reconcile(); }

        function onFlyAuth() {
            const auth = window.flyAuth;
            if (!auth || auth.phase === 'loading') return;
            const hub = document.getElementById('hub-overlay');
            if (hub && !hub.classList.contains('hidden') && state.hubTab === 'account') renderHubBody();
            if (auth.phase === 'signed_out') {
                askedUsername = false;
                switchAccount(null);
                if (state.pendingSeed) seedSampleData();
                refreshVisible();
                return;
            }
            if (auth.userId) onSignedIn(auth.userId);
            if (auth.phase === 'needs_username' && !askedUsername) {
                let pending = '';
                try { pending = localStorage.getItem(PENDING_USERNAME_KEY) || ''; } catch (_) {}
                if (/^[a-z0-9_]{3,20}$/.test(pending) && auth.chooseUsername) {
                    askedUsername = true;
                    Promise.resolve(auth.chooseUsername(pending)).then((res) => {
                        if (res && res.ok) {
                            try { localStorage.removeItem(PENDING_USERNAME_KEY); } catch (_) {}
                            return;
                        }
                        askedUsername = false;
                        openUsernameDialog();
                        const input = document.getElementById('fly-username-dialog');
                        if (input) input.value = pending;
                    }).catch(() => {
                        askedUsername = false;
                        openUsernameDialog();
                    });
                } else {
                    askedUsername = true;
                    openUsernameDialog();
                }
            }
            refreshVisible();
        }

        function openUsernameDialog() {
            openDialog(`
                <div class="space-y-4">
                    <label for="fly-username-dialog" class="block text-sm font-medium">Username</label>
                    <input id="fly-username-dialog" type="text" maxlength="20" autocomplete="username" class="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none">
                    <p class="fly-username-error text-xs text-red-500 min-h-[1rem]"></p>
                    <div class="flex justify-end gap-2 flex-wrap">
                        <button type="button" data-action="closeDialog" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">later</button>
                        <button type="button" data-action="flySubmitUsername" class="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white dark:bg-white dark:text-slate-900">continue</button>
                    </div>
                </div>
            `);
        }

        const PENDING_USERNAME_KEY = 'fly_pending_username';

        function readTypedUsername() {
            const input = document.getElementById('fly-username-dialog') || document.getElementById('fly-username');
            const name = (input && input.value ? input.value : '').trim().toLowerCase();
            const errEl = input && input.parentElement ? input.parentElement.querySelector('.fly-username-error') : null;
            return { input, name, errEl };
        }

        function stashPendingUsername(name) {
            try { localStorage.setItem(PENDING_USERNAME_KEY, name); } catch (_) {}
        }

        function flySignInGoogle() {
            const auth = window.flyAuth;
            if (!auth || !auth.signInGoogle) return;
            const typed = readTypedUsername();
            if (typed.input && typed.name && !/^[a-z0-9_]{3,20}$/.test(typed.name)) {
                if (typed.errEl) typed.errEl.textContent = 'use 3–20 letters, numbers, or underscores';
                return;
            }
            if (typed.name && /^[a-z0-9_]{3,20}$/.test(typed.name)) stashPendingUsername(typed.name);
            Promise.resolve(auth.signInGoogle()).catch(() => toast('could not sign in', 'alert-circle'));
        }

        function flySignOut() {
            const auth = window.flyAuth;
            if (!auth || !auth.signOut) return;
            Promise.resolve(auth.signOut()).catch(() => toast('could not sign out', 'alert-circle'));
        }

        async function flySubmitUsername() {
            const typed = readTypedUsername();
            const name = typed.name;
            const errEl = typed.errEl;
            const show = (msg) => {
                if (errEl) errEl.textContent = msg;
                else toast(msg, 'alert-circle');
            };
            if (!/^[a-z0-9_]{3,20}$/.test(name)) {
                show('use 3–20 letters, numbers, or underscores');
                return;
            }
            const auth = window.flyAuth;
            const signedIn = auth && auth.userId && (auth.phase === 'ready' || auth.phase === 'needs_username');
            if (!signedIn) {
                stashPendingUsername(name);
                flySignInGoogle();
                return;
            }
            try {
                const res = await auth.chooseUsername(name);
                if (!res || !res.ok) {
                    if (res && res.error === 'sign in first') {
                        stashPendingUsername(name);
                        flySignInGoogle();
                        return;
                    }
                    show((res && res.error) || 'could not save username');
                    return;
                }
                try { localStorage.removeItem(PENDING_USERNAME_KEY); } catch (_) {}
                closeDialog();
                toast('saved');
            } catch (_) {
                show('could not save username');
            }
        }

        function bootFly() {
            const main = document.getElementById('main-view');
            if (window.__flyBooted) { if (main && !main.childElementCount) { setView('home'); onFlyAuth(); } return; }
            window.__flyBooted = true;
            initTheme();
            migrateLegacyStorage();
            loadData();
            setView('home');

            /* Soft keyboard: keep focused field in view */
            if (window.visualViewport) {
                const vv = window.visualViewport;
                const onVV = () => {
                    const active = document.activeElement;
                    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
                        setTimeout(() => {
                            try { active.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
                        }, 50);
                    }
                };
                vv.addEventListener('resize', onVV);
            }

            window.addEventListener('orientationchange', () => {
                setTimeout(() => {
                    const main = document.getElementById('main-view');
                    if (main) main.scrollTop = Math.min(main.scrollTop, main.scrollHeight);
                    resizeCurve();
                }, 150);
            });

            /* Keep chart bitmap crisp on window resize, split-screen and rotation */
            let curveResizeTimer = null;
            function resizeCurve() {
                clearTimeout(curveResizeTimer);
                curveResizeTimer = setTimeout(() => {
                    const hub = document.getElementById('hub-overlay');
                    if (state.hubTab === 'curve' && hub && !hub.classList.contains('hidden')) {
                        drawCurve(false);
                    }
                }, 120);
            }
            window.addEventListener('resize', resizeCurve);

            /* Keyboard: flip flashcard with Enter/Space, dismiss layers with Escape */
            document.addEventListener('keydown', (e) => {
                const dialog = document.getElementById('dialog-overlay'), hub = document.getElementById('hub-overlay');
                const layer = !dialog.classList.contains('hidden') ? document.getElementById('dialog-box') : !hub.classList.contains('hidden') ? document.getElementById('hub-sheet') : null;
                if (e.key === 'Tab' && layer) {
                    const items = [...layer.querySelectorAll('button,input,textarea,select,summary,a[href],[tabindex="0"]')].filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
                    if (items.length) {
                        const first = items[0], last = items.at(-1);
                        if (e.shiftKey && (document.activeElement === first || !layer.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
                        else if (!e.shiftKey && (document.activeElement === last || !layer.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
                    }
                }
                if (e.target.matches?.('[role="tab"]') && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
                    e.preventDefault(); const tabs = [...document.querySelectorAll('.hub-tab')], i = tabs.indexOf(e.target);
                    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length-1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                    tabs[next].click(); tabs[next].focus(); return;
                }
                if (e.key === 'Escape') {
                    const dialog = document.getElementById('dialog-overlay');
                    if (dialog && !dialog.classList.contains('hidden')) {
                        e.preventDefault();
                        closeDialog();
                        return;
                    }
                    const hub = document.getElementById('hub-overlay');
                    if (hub && !hub.classList.contains('hidden')) {
                        e.preventDefault();
                        closeHub();
                    }
                    return;
                }
                if (e.target && e.target.id === 'revise-card' && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    if (!e.repeat) toggleFlip();
                }
            });

            // Explicit action allowlist: no inline scripts, eval or dynamic code.
            const actions = {
                openHub: (v) => openHub(v), closeHub, closeDialog,
                switchHubTab: (v) => { if (['library','progress','curve','account','settings'].includes(v)) switchHubTab(v); },
                setView: (v, stk) => { if (['home','create','revise'].includes(v)) setView(v, safeId(stk) || null); },
                selectStack: (v) => { state.selectedStackId = safeId(v) || null; renderHubBody(); resetHubScroll(); },
                openSaveStackDialog, createStackAndSave, saveCardToStack: (v) => saveCardToStack(safeId(v)),
                startAllDue:()=>startReviewPass('due'), startCoverage:()=>startReviewPass('coverage'), continueDue:()=>startReviewPass('due',state.revisingStackId),
                toggleFlip, rateReview, openEditDialog: (v) => openEditDialog(safeId(v)),
                saveEdit: (v) => saveEdit(safeId(v)), deleteCard: (v) => deleteCard(safeId(v)),
                confirmDeleteCard: (v) => confirmDeleteCard(safeId(v)),
                openDeleteStackDialog: (v) => openDeleteStackDialog(safeId(v)),
                deleteStack: (v) => deleteStack(safeId(v)), viewCardCurve: (v) => {state.forecastCardId=safeId(v);state.curveBackStackId=state.selectedStackId;switchHubTab("curve");}, returnCurveToLibrary:()=>{const stack=state.curveBackStackId;switchHubTab("library");if(state.stacks.some(s=>s.id===stack)){state.selectedStackId=stack;renderHubBody();resetHubScroll();document.querySelector("#hub-body button")?.focus({preventScroll:true});}}, toggleCurvePlayback, restartCurve: () => startCurvePlayback(true),
                flySignInGoogle, flySignOut, flySubmitUsername, toggleTheme,
                openResetConfirmDialog, confirmResetData, downloadBackup
            };
            document.addEventListener('input', event => {
                if (event.target.id !== 'curve-timeline') return;
                const requestedProgress = Number(event.target.value) / 1000;
                stopCurvePlayback();
                curvePlayer.progress = Math.max(0, Math.min(1, requestedProgress));
                paintCurveProgress();
            });
            document.addEventListener('change', event => {
                if (event.target.id === 'curve-speed' && [0.5, 1, 2].includes(Number(event.target.value))) curvePlayer.speed = Number(event.target.value);
                if (event.target.id === 'curve-target' || event.target.id === 'curve-horizon') {
                    stopCurvePlayback();
                    if (event.target.id === 'curve-target') curvePlayer.target = Number(event.target.value)===0.95?0.95:0.9;
                    else if ([7,30,90,365].includes(Number(event.target.value))) curvePlayer.horizon=Number(event.target.value);
                    curvePlayer.progress=1;
                    drawCurve();
                }
            });
            document.addEventListener('visibilitychange', () => { if (document.hidden && curvePlayer.playing) stopCurvePlayback(); });
            document.addEventListener('input', event => { if (event.target.id !== 'fly-library-search') return; const q = event.target.value.trim().toLowerCase(); let count = 0; document.querySelectorAll('[data-stack-name]').forEach(el => {const show=el.dataset.stackName.toLowerCase().includes(q); el.classList.toggle('hidden',!show); if(show) count++;}); document.getElementById('fly-no-results')?.classList.toggle('hidden',count>0); });
            document.addEventListener('change', event => {
                if (event.target.id === 'fly-import-backup') void importBackup(event.target);
                if (event.target.id === 'fly-forecast-card') {state.forecastCardId=safeId(event.target.value);const forecast=document.getElementById('fly-personal-forecast');if(forecast)forecast.innerHTML=personalForecastHTML();document.getElementById('fly-forecast-card')?.focus({preventScroll:true});}
                if (event.target.id === 'fly-retention') {
                    state.retention = Number(event.target.value)===0.95?0.95:0.9;
                    saveData({silent:true,mergeLocal:true});
                    toast('Recall target set to '+Math.round(state.retention*100)+'%');
                }
            });
            // Update due counts as same-day steps mature, without interrupting a study card or draft.
            setInterval(() => {
                if (document.hidden || actionPending || document.activeElement?.matches('input,textarea,select')) return;
                const summary = document.getElementById('home-summary');
                if (summary) summary.textContent = (isPristineSeed() ? 'Sample · ' : '') + state.cards.filter(c=>isDue(evaluateCard(c))).length + ' due · ' + state.stacks.length + ' stacks';
                if (state.view === 'revise' && (!state.reviseMode || state.reviseIndex>=state.reviseQueue.length) && !document.activeElement?.matches('button')) renderView();
                const hub = document.getElementById('hub-overlay');
                if (hub && !hub.classList.contains('hidden') && state.hubTab==='progress') renderHubBody();
            },30000);
            document.addEventListener('click', event => {
                const control = event.target.closest?.('[data-action]');
                if (!control || !document.getElementById('fly-root')?.contains(control) || !Object.hasOwn(actions, control.dataset.action) || control.disabled) return;
                if (control.dataset.overlay && event.target !== control) return;
                actions[control.dataset.action](control.dataset.arg, control.dataset.stack);
            });
            window.addEventListener('fly-auth', onFlyAuth);
            window.addEventListener('focus', () => { void reconcile(); });
            window.addEventListener('online', () => { void reconcile(); });
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') void reconcile();
            });
            onFlyAuth();
        }
        window.bootFly = bootFly;
