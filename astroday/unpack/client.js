// Runs in lunar-web's /app only. Isolate the visual layer from cabinet selectors.
const titles = [
  'Мой образ',
  'Моя ценность',
  'Мой голос',
  'Мой дом',
  'Моя радость',
  'Мой ритм',
  'Мы вдвоём',
  'Доверие',
  'Горизонты',
  'Моё дело',
  'Свои люди',
  'Тишина',
]
const signs = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpio',
  'sagittarius',
  'capricorn',
  'aquarius',
  'pisces',
]
const signNames = 'Овен Телец Близнецы Рак Лев Дева Весы Скорпион Стрелец Козерог Водолей Рыбы'.split(' ')
const cases = 'Овне Тельце Близнецах Раке Льве Деве Весах Скорпионе Стрельце Козероге Водолее Рыбах'.split(
  ' ',
)
const names = {
  Sun: 'Солнце',
  Moon: 'Луна',
  Mercury: 'Меркурий',
  Venus: 'Венера',
  Mars: 'Марс',
  Jupiter: 'Юпитер',
  Saturn: 'Сатурн',
  Uranus: 'Уран',
  Neptune: 'Нептун',
  Pluto: 'Плутон',
}
const roman = 'I II III IV V VI VII VIII IX X XI XII'.split(' ')
const errors = {
  date: 'Проверь дату и местное время рождения. Нужна существующая дата с 1900 года, не в будущем.',
  place: 'Выбери город из списка подсказок. Если его нет, уточни название.',
  fold: 'В этот день часы перевели назад, и такое время было дважды. Уточни смещение времени или открой общее письмо.',
  gap: 'Из-за перевода часов такого времени в городе не было. Проверь запись или открой общее письмо.',
  polar: 'На этой широте Плацидус не дал достоверных домов. Можно прочесть общее письмо.',
  partial:
    'Данные карты неполные. Не могу подтвердить все дома и планеты. Попробуй ещё раз или прочти общее письмо.',
  profile: 'В профиле нет карты с подтверждённым временем. Можно рассчитать отдельно.',
  expired: 'Срок расчёта истёк. Рассчитай карту ещё раз.',
  session: 'Сессия изменилась. Открой календарь заново.',
  locked: 'Это письмо пока закрыто. Обнови календарь позже.',
  closed: 'Сезон завершён.',
  unavailable: 'Не удалось получить ответ. Проверь соединение и попробуй ещё раз.',
}
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const paras = (s) =>
  s
    .split('\n\n')
    .map((p) => '<p>' + esc(p) + '</p>')
    .join('')
const tg = window.Telegram?.WebApp?.BackButton
let state,
  calc,
  screen,
  mode,
  launch,
  revision = 0,
  busy = false
const scrollLock = document.createElement('style')
scrollLock.textContent = 'html.ad-unpack-active,html.ad-unpack-active body{overflow:hidden!important}'
document.head.append(scrollLock)
async function api(action, data = {}) {
  const r = await fetch('/_api/unpack/' + action, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Unpack': '1' },
    body: JSON.stringify({ scope: state?.scope, ...data }),
    signal: AbortSignal.timeout(20000),
  })
  const v = await r.json()
  if (!r.ok) throw Error(v.error)
  return v
}
function seal(n, hero = false) {
  const spokes = Array.from(
    { length: 12 },
    (_, i) => '<path transform="rotate(' + i * 30 + ')" d="M0 -42V-30"/>',
  ).join('')
  const star = '<path d="M0-24Q2-3 19 0Q2 3 0 24Q-2 3-19 0Q-2-3 0-24Z" fill="currentColor" stroke="none"/>'
  return `<svg aria-hidden="true" class="seal" viewBox="-52 -52 104 104" fill="none" stroke="currentColor" stroke-width=".8">
    <circle r="49"/><circle r="46" stroke-dasharray="1.1 3.1"/><circle r="42"/><circle r="30"/>
    <g transform="rotate(${(n - 1) * 30 - 15})"><path d="M0 -42A42 42 0 0 1 21 -36.37L15 -25.98A30 30 0 0 0 0 -30Z" fill="currentColor"/>${spokes}</g>
    ${hero ? star : '<text x="0" y="10" text-anchor="middle" stroke="none" fill="currentColor" font-family="Georgia" font-size="30">' + roman[n - 1] + '</text>'}
  </svg>`
}
const root = document.createElement('div')
const shadow = root.attachShadow({ mode: 'open' })
shadow.innerHTML =
  '<style>' + css + '</style><dialog aria-label="Распакуй себя"><div class="stage"></div></dialog>'
document.body.append(root)
const dialog = shadow.querySelector('dialog'),
  stage = shadow.querySelector('.stage')
const $ = (id) => shadow.getElementById(id)

function addEntry(container) {
  const el = document.createElement('div')
  const s = el.attachShadow({ mode: 'open' })
  s.innerHTML = `<style>${css}</style><button class="banner">${seal(1, true)}<span><small>12 дней · 12 домов · 17–28 декабря</small><b>Распакуй себя</b><em>Открыть календарь →</em></span></button>`
  container.prepend(el)

  const button = s.querySelector('button')
  button.onclick = () => start(button)
}
function clear() {
  stage.style.visibility = ''
  revision++
  mode = calc = state = null
  busy = false
  stage.replaceChildren()
}
function close() {
  clear()
  dialog.close()
  document.documentElement.classList.remove('ad-unpack-active')
  try {
    tg?.offClick(back)
    window.wlTelegramBack && tg?.onClick(window.wlTelegramBack)
    window.syncTelegramBackButton?.()
  } catch {}
  launch?.focus({ preventScroll: true })
}
function back() {
  if (screen === 'letter' || screen === 'form') grid(screen === 'letter' ? 'day1' : 'map')
  else close()
}
dialog.addEventListener('cancel', (e) => {
  e.preventDefault()
  back()
})
function render(page, body, focus) {
  screen = page
  revision++
  busy = false
  stage.innerHTML = `<header><button id="back" aria-label="${page === 'grid' ? 'Вернуться в ASTRODAY' : 'К календарю'}">‹</button><span>ASTRODAY <i>✦</i> ${state?.preview ? 'ПРЕВЬЮ' : '12 ДОМОВ'}</span><button id="close" aria-label="Закрыть">×</button></header><main>${body}<p class="error" id="message" role="alert"></p></main>`
  $('close').onclick = page === 'letter' ? back : close
  $('back').onclick = back
  dialog.scrollTop = 0
  const target = $(focus) || stage.querySelector('h1')
  if (target) {
    target.tabIndex = focus ? 0 : -1
    target.focus({ preventScroll: true })
    if (focus) target.scrollIntoView({ block: 'nearest' })
  }
}
function report(e) {
  if (['closed', 'session'].includes(e.message)) {
    clear()
    render('stop', '<h1>' + errors[e.message] + '</h1>')
    return
  }
  const msg = $('message')
  if (msg) {
    msg.textContent = errors[e.message] || errors.unavailable
    msg.scrollIntoView({ block: 'nearest' })
  }
}
async function run(fn, label, button) {
  if (busy) return
  busy = true
  const rev = revision,
    prev = button?.innerHTML
  if (button) {
    button.disabled = true
    if (button.classList.contains('box')) button.setAttribute('aria-busy', 'true')
    else button.textContent = label
  }
  if ($('message')) $('message').textContent = ''
  try {
    const next = await fn()
    if (rev === revision) next()
  } catch (e) {
    if (rev === revision) report(e)
  } finally {
    if (revision === rev) {
      busy = false
      if (button) {
        button.disabled = false
        button.removeAttribute('aria-busy')
        button.innerHTML = prev
      }
    }
  }
}
function start(button) {
  clear()
  launch = button
  if (!dialog.open) {
    dialog.showModal()
    document.documentElement.classList.add('ad-unpack-active')
    try {
      window.wlTelegramBack && tg?.offClick(window.wlTelegramBack)
      tg?.onClick(back)
      tg?.show()
    } catch {}
  }
  render(
    'loading',
    '<h1>Открываю календарь…</h1><button class="primary" id="again" hidden>Повторить</button>',
  )
  $('again').onclick = () => start(launch)
  run(async () => {
    try {
      const data = await api('state')
      return () => {
        state = data
        grid()
      }
    } catch (e) {
      if ($('again')) $('again').hidden = false
      throw e
    }
  })
}
const planetList = (list) => list.map((p) => names[p]).join(', ') || 'Без планет'
function grid(focus) {
  const summary = calc
    ? `<div class="headline">I дом · ${signNames[signs.indexOf(calc.houses[0].sign)]} · ${planetList(calc.houses[0].planets)}</div><details><summary>Моя карта · 12 домов</summary><ol>${calc.houses.map((h) => '<li><b>' + roman[h.house - 1] + '</b> <strong>' + signNames[signs.indexOf(h.sign)] + '</strong> <span>' + planetList(h.planets) + '</span></li>').join('')}</ol><small>Тропический зодиак · Плацидус</small></details>`
    : ''
  const boxes = state.days
    .map((d, i) => {
      const date = new Date(d.day + 'T00:00Z').toLocaleDateString('ru', {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      })
      const read = state.opened.includes(i + 1)
      return `<button class="box ${d.available ? 'ready' : ''}" id="day${i + 1}" aria-label="${i + 1} дом. ${titles[i]}. ${date}. ${d.available ? (read ? 'Открыто — перечитать' : 'Можно открыть') : 'Закрыто'}">
      <span class="lid"></span><span class="date">${date}</span>${seal(i + 1)}<b>${titles[i]}</b>
      <span class="status">${d.available ? (read ? 'Перечитать' : 'Открыть →') : 'Закрыто'}</span></button>`
    })
    .join('')
  render(
    'grid',
    `<div class="intro"><div class="eyebrow"><i>✦</i> 12 писем к себе <i>✦</i></div><h1>Распакуй <em>себя</em></h1>
    <p>Какие решения ты до сих пор принимаешь ради чужого одобрения? Открывай по одному дому в день и выбирай, что заберёшь с собой в 2027 год.</p></div>
    <section class="map">${summary}
    ${state.profile && !calc ? '<button id="profile" class="primary">Использовать мою карту</button>' : ''}
    <button id="map" class="${mode || state.profile ? 'plain' : 'primary'}">${calc ? 'Рассчитать другую карту' : state.profile ? 'Рассчитать отдельно' : 'Рассчитать мою карту'}</button>
    ${mode === 'general' ? '<p>Можно начать с того, что ты сама замечаешь в себе. Открой общее письмо и практику.</p>' : !calc ? '<button id="general" class="plain">Не знаю точное время</button>' : ''}</section>
    <div class="rail"><strong>Декабрь</strong><span>Открыто ${state.opened.length} из 12</span></div>
    <div id="locked" role="status"></div><div class="boxes">${boxes}</div><small class="foot">Каждый день в 00:00 · ${state.zone === 'Asia/Novokuznetsk' ? 'Кемерово (UTC+7)' : esc(state.zone)}${state.preview ? '<br>Превью 17 декабря · готов первый дом' : ''}</small>`,
    focus,
  )
  $('map').onclick = form
  if ($('general'))
    $('general').onclick = () => {
      mode = 'general'
      grid('day1')
    }
  if ($('profile')) $('profile').onclick = () => calculate('profile', {}, $('profile'))
  state.days.forEach((d, i) => {
    const button = $('day' + (i + 1))
    button.onclick = () => {
      if (!d.available) {
        const hint = $('locked')
        hint.textContent =
          roman[i] +
          ' дом · ' +
          (d.prepared || state.preview
            ? 'Откроется ' + Number(d.day.slice(8)) + ' декабря'
            : 'Письмо ещё готовится') +
          (state.preview ? ' · в превью только I дом' : '')

        hint.scrollIntoView({ block: 'nearest' })
        return
      }
      if (!mode) return form()
      run(
        async () => {
          const { letter } = await api('open', { mode, ticket: calc?.ticket, day: i + 1 })
          if (button.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            button.classList.add('unsealed')
            await new Promise((resolve) => setTimeout(resolve, 180))
          }
          return () => {
            if (!state.opened.includes(i + 1)) state.opened.push(i + 1)
            showLetter(letter)
          }
        },
        'Открываю…',
        button,
      )
    }
  })
}
function calculate(action, data, button) {
  run(
    async () => {
      const result = await api(action, data)
      return () => {
        mode = 'personal'
        calc = result
        grid('day1')
      }
    },
    'Считаю 12 домов…',
    button,
  )
}
function form() {
  render(
    'form',
    `<div class="eyebrow">Личная карта</div><h1>Когда и где<br><em>ты родилась?</em></h1>
    <p>Нужны местное время и город рождения. Расчёт не изменит профиль.</p>
    ${state.preview ? '<button class="demo" id="demo">Попробовать на примере · Москва, 07:00</button>' : ''}
    <form><label>Дата рождения<input id="date" type="date" required min="1900-01-01"></label>
    <label>Местное время<input id="time" type="time" step="60" required></label>
    <label class="check"><input type="checkbox" id="unknown"> Не знаю точное время</label>
    <label id="place">Город рождения<input id="city" placeholder="Введи название города" autocomplete="off" required></label>
    <div id="cities"></div><small id="found" role="status"></small>
    <button id="submit" class="primary">Рассчитать 12 домов</button></form>
    <button id="without" class="plain">Читать без карты</button>
    <small>Данные нужны только для расчёта. Мы не сохраняем анкету. Города · GeoNames.</small>`,
  )
  let id,
    seq = 0,
    timer
  const rev = revision
  const city = $('city')
  for (const field of ['date', 'time', 'city', 'unknown']) {
    $(field).addEventListener('input', () => {
      $('message').textContent = ''
    })
  }
  city.oninput = () => {
    id = null
    const n = ++seq
    clearTimeout(timer)
    $('cities').replaceChildren()
    const q = city.value.trim()
    $('found').textContent = ''
    if (q.length < 2) return
    $('found').textContent = 'Ищу город…'
    timer = setTimeout(async () => {
      if (rev !== revision) return
      try {
        const { places } = await api('places', { q })
        if (rev !== revision || seq !== n) return
        $('found').textContent = places.length
          ? 'Выбери город из списка'
          : 'Город не найден. Уточни название.'
        places.forEach((p) => {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.textContent = p.label
          btn.onclick = () => {
            id = p.id
            city.value = p.label.split(' · ')[0]
            $('cities').replaceChildren()
            $('found').textContent = 'Выбрано · ' + p.label
            $('submit').focus()
          }
          $('cities').append(btn)
        })
      } catch (e) {
        if (rev === revision && n === seq)
          $('found').textContent = 'Не удалось найти город. Проверь название и попробуй ещё раз.'
      }
    }, 250)
  }
  $('unknown').onchange = () => {
    const no = $('unknown').checked
    $('time').disabled = city.disabled = $('date').disabled = no
    $('place').hidden = no
    $('cities').hidden = no
    $('found').textContent = no
      ? 'Время и место меняют положение домов. Без точного времени оставим общее письмо и практику.'
      : ''
    $('submit').textContent = no ? 'Открыть календарь' : 'Рассчитать 12 домов'
    if (no) {
      seq++
      clearTimeout(timer)
    }
  }
  $('without').onclick = () => {
    mode = 'general'
    calc = null
    grid('day1')
  }
  stage.querySelector('form').onsubmit = (e) => {
    e.preventDefault()
    if ($('unknown').checked) return $('without').click()
    if (!id) {
      city.focus()
      return report(Error('place'))
    }
    calculate('calculate', { date: $('date').value, time: $('time').value, id }, $('submit'))
  }
  if ($('demo'))
    $('demo').onclick = () => {
      $('unknown').checked = false
      $('unknown').onchange()
      $('date').value = '1991-09-17'
      $('time').value = '07:00'
      city.value = 'Москва'
      city.oninput()
    }
}
function showLetter(l) {
  const idx = signs.indexOf(l.sign)
  render(
    'letter',
    `<article>${seal(1)}<div class="eyebrow">17 декабря · Дом I</div><h1>${esc(l.title)}</h1>
    <div class="hook">${paras(l.hook)}</div>
    ${
      l.sign
        ? `<aside>Твой первый дом начинается ${idx === 7 ? 'во' : 'в'} ${cases[idx]}.<br>${l.planets.length ? 'В этом доме — ' + planetList(l.planets.map((p) => p.body)) + '.' : 'В нём нет планет. Первое впечатление разберём по знаку Асцендента.'}</aside>`
        : '<aside>Общее письмо. Без точного времени рождения мы не знаем, где начинаются дома. Сегодня поработаем с тем, что ты можешь заметить сама.</aside>'
    }
    ${paras(l.reading)}
    ${(l.planets || []).map((p) => '<h2>' + names[p.body] + ' в первом доме</h2>' + paras(p.text)).join('')}
    ${l.together ? '<div class="synthesis"><h2>Как это проявляется вместе</h2>' + paras(l.together) + '</div>' : ''}
    <div class="line">✦</div>
    <div class="eyebrow">Что меняем в 2027 году</div>
    ${l.choices.map(([t, p], i) => '<h3>0' + (i + 1) + '. ' + esc(t) + '</h3><p>' + esc(p) + '</p>').join('')}
    <section class="practice"><div class="eyebrow">Практика дня</div><h2>Две фотографии</h2>${l.practice.map(([time, t, p]) => '<h3>' + esc(t) + ' · ' + esc(time) + '</h3><p>' + esc(p) + '</p>').join('')}<small>Фото и ответы остаются у тебя. Ничего отправлять не нужно.</small></section>
    <section class="takeaway"><div class="eyebrow">Моё правило на 2027 год</div><p>${esc(l.rule)}</p></section>
    <button id="done" class="primary">Вернуться к коробочкам</button></article>`,
  )
  $('done').onclick = back
}
for (const selector of ['#guest', '#view-day .wl-home', '#view-day']) {
  const host = document.querySelector(selector)
  if (host) {
    addEntry(host)
    if (selector !== '#guest') break
  }
}
document.addEventListener('visibilitychange', async () => {
  if (!dialog.open) return
  if (document.hidden) {
    stage.style.visibility = 'hidden'
    return
  }
  const rev = revision
  try {
    const data = await api('state')
    if (rev === revision) {
      if (data.scope !== state?.scope) close()
      else if (screen === 'grid') {
        state = data
        grid()
      }
    }
  } catch {
    if (rev === revision) close()
  } finally {
    stage.style.visibility = ''
  }
})
window.addEventListener('pagehide', () => {
  if (dialog.open) close()
})
