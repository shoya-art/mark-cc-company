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
  function textLine(label, className = 'reflection-meta') { return el('p',label,className); }
  function time(iso) { return dateTime.format(new Date(iso)); }
  function message(value, focus = false) {
    status.classList.remove('reflection-thanks');
    status.textContent = value;
    if (focus) status.focus();
  }
  function thankMember(name) {
    const recipient = name ? name.replace(/(?:さん)+$/u,'') + 'さんと' : '';
    const encouragement = el('span');
    encouragement.append(el('span','これからも一緒に'),el('span','頑張っていきましょう！'));
    status.classList.add('reflection-thanks');
    status.replaceChildren(
      el('strong','ご回答ありがとうございます！'),
      el('span',recipient + '一緒に頑張っていけるのを'),
      el('span','楽しみにしています。'),
      encouragement
    );
    status.focus();
  }
  function problem(code) { return Object.assign(new Error('Reflection request failed'), {code}); }

  // The optional reason belongs to Q5 and does not take a number.
  function numberedQuestions(questions) {
    let number = 0;
    return questions.map(q => q.id === 'talk_satisfaction_reason'
      ? q : {...q, label:'Q' + (++number) + '. ' + q.label});
  }

  function openForm(card, record, opener, recipient) {
    if (card.querySelector('form')) return;
    opener.hidden = true;
    const form = el('form',null,'reflection-form');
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
    const send = button('回答を送信する','reflection-primary'); send.type = 'submit';
    const close = button('閉じる');
    const notice = textLine('','reflection-form-status'); notice.setAttribute('role','status');
    actions.append(send,close);
    form.append(textLine('送信後は回答の確認・追記はできません。'),actions,notice);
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
        await rpc('lily_submit_reflection',{p_reflection_id:record.id,p_request_id:pendingRequest.id,p_answers:answers});
        if (generation !== formGeneration) return;
        card.remove();
        if (!content.querySelector('article')) content.replaceChildren();
        thankMember(recipient.name);
      } catch (error) {
        if (generation !== formGeneration) return;
        if (error.code === 'signed-out') { signedOut(); return; }
        if (error.code === 'P0410') {
          await load('このフォームはすでに送信されています。'); return;
        }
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
    // Older API responses may still include completed forms. Never render those.
    const pending = records.filter(item => item.kind === 'phone' &&
      item.status === 'pending' && !item.submissions?.length);
    if (!pending.length) {
      content.append(textLine('いま届いている質問はありません。','reflection-empty'));
      return;
    }
    // Keep the optional display name local to this set of forms. Never delay saving for it.
    const recipient = {name:''};
    if (MemberAuth.profileFor) {
      MemberAuth.profileFor(client,activeUser,'name').then(profile => {
        const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
        if (name && !name.includes('@')) recipient.name = name;
      }).catch(() => { /* The same confirmation works without a name. */ });
    }
    content.append(textLine('書けるところから、自分のペースで大丈夫です。','reflection-lead'));
    for (const item of pending) {
      const card = el('article',null,'reflection-card');
      card.append(el('h2',item.title),textLine('面談日時：' + time(item.meeting_at)));
      const action = button('回答する','reflection-primary');
      action.addEventListener('click',() => openForm(card,item,action,recipient));
      card.append(action);
      content.append(card);
    }
  }

  function signedOut() {
    generation++; activeUser = null; content.replaceChildren();
    message('会員サイトのIDでログインすると、届いた質問に回答できます。');
    login.hidden = false; retry.hidden = true;
  }

  async function rpc(name, args = {}) {
    const {data,error} = await client.rpc(name,args);
    if (error || !data) throw problem(error?.code === 'PGRST301' || error?.code === 'PGRST303' ? 'signed-out' : error?.code);
    return data;
  }

  async function load(info = '') {
    const revision = ++generation;
    login.hidden = retry.hidden = true;
    content.replaceChildren();
    message('読み込み中です。');
    try {
      const user = await client.auth.getUser();
      if (revision !== generation) return;
      if (user.error && MemberAuth.kind(user.error) !== 'session') throw problem('network');
      if (!user.data?.user || user.error) { signedOut(); return; }
      activeUser = user.data.user.id;
      const data = await rpc('lily_my_support');
      if (revision !== generation) return;
      renderForms(data.reflections);
      message(info,!!info);
    } catch(error) {
      if (revision !== generation) return;
      content.replaceChildren();
      if (error.code === 'signed-out') { signedOut(); return; }
      message('振り返りを読み込めませんでした。時間をおいてお試しください。');
      retry.hidden = false;
    }
  }
  retry.addEventListener('click',() => void load());
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'INITIAL_SESSION') return;
    if (!session?.user) { signedOut(); return; }
    if (activeUser !== session.user.id) {
      generation++; content.replaceChildren(); message(''); activeUser = session.user.id;
      setTimeout(() => void load(),0);
    }
  });
  window.addEventListener('pagehide',() => { generation++; content.replaceChildren(); message(''); });
  window.addEventListener('pageshow',event => { if (event.persisted) void load(); });
  void load();
})();
