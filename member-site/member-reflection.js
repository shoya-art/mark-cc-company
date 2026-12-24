(() => {
  'use strict';
  const status = document.getElementById('reflection-status');
  const retry = document.getElementById('reflection-retry');
  const content = document.getElementById('reflection-content');
  const login = document.getElementById('reflection-login');
  const dateTime = new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
  let generation = 0, activeUser = null;
  // A shared link carries no identity. Ignore query strings and URL session fragments.
  if (location.search || location.hash) history.replaceState(null,'',location.pathname);
  if (!window.supabase || !window.MemberAuth) {
    message('読み込めませんでした。通信環境を確認してから、もう一度お試しください。');
    retry.hidden = false; retry.onclick = () => location.reload(); return;
  }
  const client = MemberAuth.createClient('https://ejcajjtptbrcwmgzqhjz.supabase.co','sb_publishable_LF8EU4bFZpegd6wZPXGynQ_j_nkEGdP');
  function el(name, text, className) {
    const node = document.createElement(name);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(label, className = 'reflection-secondary') {
    const b = el('button',label,className); b.type = 'button'; return b;
  }
  function section(label, id) {
    const s = el(label ? 'section' : 'div',null,'reflection-section');
    if (id) s.id = id;
    if (label) s.append(el('h2',label));
    content.append(s); return s;
  }
  function textLine(label, className = 'reflection-meta') { return el('p',label,className); }
  function time(iso) { return dateTime.format(new Date(iso)); }
  function message(value, focus = false) { status.textContent = value; if (focus) status.focus(); }
  function problem(code) { return Object.assign(new Error('Reflection request failed'), {code}); }

  // Number the complete form before skipping blank answers in each saved entry.
  function numberedQuestions(questions) {
    let number = 0;
    return questions.map(q => q.id === 'talk_satisfaction_reason'
      ? q : {...q, label:'Q' + (++number) + '. ' + q.label});
  }

  function answerText(question, value) {
    if (value == null) return '未回答';
    const selected = v => question.choices?.find(c => c.value === v)?.label ?? String(v);
    if (question.type === 'multiple') return value.map(selected).join('、');
    if (question.type === 'single') return selected(value);
    return String(value) + (question.type === 'score' ? ' 点' : '');
  }

  function renderHistory(card, record) {
    const questions = numberedQuestions(record.questions);
    for (const entry of record.submissions) {
      const history = el('details',null,'reflection-history');
      history.id = 'entry-' + entry.id;
      const list = el('dl');
      for (const q of questions) {
        if (!Object.hasOwn(entry.answers,q.id)) continue;
        list.append(el('dt',q.label),el('dd',answerText(q,entry.answers[q.id])));
      }
      history.append(el('summary','回答日時：' + time(entry.submitted_at)),list);
      card.append(history);
    }
  }

  function openForm(card, record, opener) {
    if (card.querySelector('form')) return;
    opener.hidden = true;
    const form = el('form',null,'reflection-form');
    if (record.submissions.length) form.append(textLine('前の回答はそのまま残ります。今回は新しい記録として保存します。'));
    const fields = [];
    for (const [index,q] of numberedQuestions(record.questions).entries()) {
      const field = el('fieldset');
      if (record.kind === 'phone' && record.fixed_version === 2 && q.id === 'talk_satisfaction_reason') {
        field.classList.add('reflection-satisfaction-reason');
      }
      const questionName = 'q-' + record.id + '-' + index;
      const questionLabel = q.label + (q.required ? '（必須）' : '');
      const legend = el('legend',questionLabel);
      legend.id = questionName + '-label';
      field.append(legend);
      if (q.scale_note) {
        const scale = textLine(q.scale_note); scale.id = questionName + '-hint'; field.append(scale);
      }
      const controls = [];
      const describe = control => {
        if (q.scale_note) control.setAttribute('aria-describedby',questionName + '-hint');
        controls.push(control);
        return control;
      };
      if (q.type === 'text') {
        const input = describe(el('textarea')); input.maxLength = 4000;
        input.required = !!q.required;
        input.setAttribute('aria-labelledby',legend.id);
        field.append(input);
      } else if (q.type === 'score') {
        const select = describe(el('select')); select.required = !!q.required;
        select.setAttribute('aria-labelledby',legend.id);
        select.append(Object.assign(el('option','選択してください'),{value:''}));
        for (let n=q.min;n<=q.max;n++) select.append(Object.assign(el('option',n + ' 点'),{value:String(n)}));
        field.append(select);
      } else {
        for (const choice of q.choices) {
          const label = el('label',null,'reflection-choice');
          const control = describe(el('input')); control.type = q.type === 'multiple' ? 'checkbox' : 'radio';
          control.name = questionName; control.value = choice.value;
          control.required = q.type === 'single' && !!q.required;
          label.append(control,el('span',choice.label)); field.append(label);
        }
      }
      fields.push({q,controls});
      form.append(field);
    }
    const actions = el('div',null,'reflection-form-actions');
    const send = button('回答を保存する','reflection-primary'); send.type = 'submit';
    const close = button('閉じる');
    const notice = textLine('','reflection-form-status'); notice.setAttribute('role','status');
    actions.append(send,close); form.append(actions,notice);
    close.addEventListener('click',() => { form.remove(); opener.hidden = false; opener.focus(); });
    const formGeneration = generation;
    let pendingRequest;
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (send.disabled) return;
      const answers = Object.create(null);
      for (const {q,controls} of fields) {
        const value = q.type === 'multiple' ? controls.filter(c => c.checked).map(c => c.value)
          : q.type === 'single' ? controls.find(c => c.checked)?.value : controls[0].value.trim();
        if (!value || (Array.isArray(value) && !value.length)) {
          if (!q.required) continue;
          notice.textContent = '必須の質問に回答してください。';
          controls[0].focus(); return;
        }
        answers[q.id] = q.type === 'score' ? Number(value) : value;
      }
      if (!Object.keys(answers).length) { notice.textContent = '書けるところをひとつ選んで回答してください。'; return; }
      const payload = JSON.stringify(answers);
      if (pendingRequest?.payload !== payload) {
        if (!window.crypto?.randomUUID) {
          notice.textContent = 'このブラウザーでは保存できません。SafariまたはChromeで開き直してください。'; return;
        }
        pendingRequest = {payload,id:crypto.randomUUID()};
      }
      send.disabled = close.disabled = true;
      notice.textContent = '保存中です。';
      try {
        const result = await rpc('lily_submit_reflection',{p_reflection_id:record.id,p_request_id:pendingRequest.id,p_answers:answers});
        if (generation !== formGeneration) return;
        await load('回答を保存しました。下の「回答の履歴」から見返せます。',result.id);
      } catch (error) {
        if (generation !== formGeneration) return;
        if (error.code === 'signed-out') { signedOut(); return; }
        notice.textContent = error.code === '22023' ? '回答の内容を確認してください。'
          : '保存を確認できませんでした。入力を残したまま、もう一度お試しください。';
        send.disabled = close.disabled = false;
      }
    });
    opener.after(form);
    form.querySelector('legend').tabIndex = -1;
    form.querySelector('legend').focus();
  }

  function renderForms(records) {
    const pending = records.filter(item => item.status === 'pending');
    const answered = records.filter(item => item.status === 'answered');
    for (const [label, list, blank] of [
      [null,pending,'いま届いている質問はありません。'],
      ['回答の履歴',answered,'まだ回答はありません。'],
    ]) {
      const s = section(label);
      if (!list.length) s.append(textLine(blank,'reflection-empty'));
      for (const item of list) {
        const card = el('article',null,'reflection-card');
        card.append(el(label ? 'h3' : 'h2',item.title));
        card.append(textLine('面談日時：' + time(item.meeting_at)));
        const action = button(item.status === 'pending' ? '回答する' : '回答を追記する',
          item.status === 'pending' ? 'reflection-primary' : 'reflection-secondary');
        action.addEventListener('click',() => openForm(card,item,action));
        card.append(action); renderHistory(card,item); s.append(card);
      }
    }
  }

  function signedOut() {
    generation++; activeUser = null; content.replaceChildren();
    message('会員サイトのIDでログインすると、ご自身の質問と回答を確認できます。');
    login.hidden = false; retry.hidden = true;
  }

  async function rpc(name, args = {}) {
    const {data,error} = await client.rpc(name,args);
    if (error || !data) throw problem(error?.code === 'PGRST301' || error?.code === 'PGRST303' ? 'signed-out' : error?.code);
    return data;
  }

  async function load(saved = '',savedId) {
    const revision = ++generation;
    login.hidden = retry.hidden = true;
    content.replaceChildren();
    message(saved || '読み込み中です。');
    try {
      const user = await client.auth.getUser();
      if (revision !== generation) return;
      if (user.error && MemberAuth.kind(user.error) !== 'session') throw problem('network');
      if (!user.data?.user || user.error) { signedOut(); return; }
      activeUser = user.data.user.id;
      const data = await rpc('lily_my_support');
      if (revision !== generation) return;
      renderForms(data.reflections.filter(item => item.kind === 'phone'));
      message(saved,!!saved);
      const latest = savedId && document.getElementById('entry-'+savedId);
      if (latest) latest.open = true;
    } catch(error) {
      if (revision !== generation) return;
      content.replaceChildren();
      if (error.code === 'signed-out') { signedOut(); return; }
      message(saved ? '回答は保存されました。履歴はもう一度読み込んでご確認ください。'
        : '振り返りを読み込めませんでした。時間をおいてお試しください。');
      retry.hidden = false;
    }
  }
  retry.addEventListener('click',() => void load());
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'INITIAL_SESSION') return;
    if (!session?.user) { signedOut(); return; }
    if (activeUser !== session.user.id) {
      generation++; content.replaceChildren(); activeUser = session.user.id;
      setTimeout(() => void load(),0);
    }
  });
  window.addEventListener('pagehide',() => { generation++; content.replaceChildren(); });
  window.addEventListener('pageshow',event => { if (event.persisted) void load(); });
  void load();
})();
