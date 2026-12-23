// 복지콕 서비스 워커 (SPEC.md 8장 '연결이 끊겨도 마지막 화면 열기')
// - 열 때마다 먼저 인터넷에서 새 화면을 받는다. 받으면 그것을 보여 주고 저장본을 바꾼다.
// - 5초 안에 못 받거나 인터넷이 없으면 저장해 둔 화면을 보여 준다.
// - 저장하는 것은 아래 '저장할_주소'의 복지콕 파일뿐이다. 누리집(바깥 사이트)은 저장하지 않는다.
// - 저장해 둔 화면을 꺼낼 때는 <html> 에 저장한 때(data-saved-at)를 적어 화면이 표시를 띄우게 한다.

const 저장소_이름 = "bokjikok-v1";      // 이 이름으로 시작하는 저장소만 만들고 지운다
const 저장소_앞글자 = "bokjikok-";
const 기다리는_시간 = 5000;               // 5초 (SPEC 8장)
const 저장한때_칸 = "x-bokjikok-saved-at";

// sw.js 가 있는 곳을 기준으로 한 복지콕 파일 주소 (공개 저장소 목록, sw.js 자신은 브라우저가 따로 챙긴다)
const 저장할_주소 = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
].map(주소 => new URL(주소, self.location).href);

// 화면(HTML) 주소: 저장본을 꺼낼 때 저장한 때를 적어 넣는 대상
const 화면_주소 = 저장할_주소.slice(0, 2);

function 저장할_것인가(요청) {
  if (요청.method !== "GET") return false;
  const 주소 = new URL(요청.url);
  return 저장할_주소.includes(주소.origin + 주소.pathname);
}

// 쿼리(?…)는 떼고 같은 파일로 본다
function 저장_열쇠(요청) {
  const 주소 = new URL(요청.url);
  return 주소.origin + 주소.pathname;
}

// 인터넷에서 받은 것을 저장한 때와 함께 저장한다
async function 저장하기(열쇠, 응답) {
  const 머리 = new Headers(응답.headers);
  머리.set(저장한때_칸, String(Date.now()));
  const 저장본 = new Response(await 응답.blob(), {
    status: 응답.status,
    statusText: 응답.statusText,
    headers: 머리,
  });
  const 저장소 = await caches.open(저장소_이름);
  await 저장소.put(열쇠, 저장본);
}

// 인터넷에서 받는다. 브라우저의 보통 캐시(GitHub Pages 10분)를 건너뛰고 서버에 새 것인지 묻는다
async function 인터넷에서_받기(열쇠) {
  const 응답 = await fetch(열쇠, { cache: "no-cache" });
  if (응답.ok) await 저장하기(열쇠, 응답.clone());
  return 응답;
}

// 저장본을 꺼낸다. 화면이면 <html> 에 저장한 때를 적어 준다
async function 저장본_꺼내기(열쇠) {
  const 저장소 = await caches.open(저장소_이름);
  const 저장본 = await 저장소.match(열쇠);
  if (!저장본) return null;
  if (!화면_주소.includes(열쇠)) return 저장본;
  const 저장한때 = 저장본.headers.get(저장한때_칸) || "";
  const 글 = await 저장본.text();
  const 새_글 = 글.replace(/<html\b/i, `<html data-saved-at="${저장한때.replace(/\D/g, "")}"`);
  return new Response(새_글, { status: 200, headers: 저장본.headers });
}

// 처음 설치될 때 복지콕 파일을 모두 받아 둔다 (그래서 한 번만 열어도 끊긴 뒤 열린다)
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    for (const 열쇠 of 저장할_주소) {
      const 응답 = await 인터넷에서_받기(열쇠);
      if (!응답.ok) throw new Error("받지 못함: " + 열쇠);
    }
    await self.skipWaiting();
  })());
});

// 예전 판 저장소를 지운다. 같은 주소(github.io)의 다른 저장소 것은 건드리지 않는다
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const 이름 of await caches.keys()) {
      if (이름.startsWith(저장소_앞글자) && 이름 !== 저장소_이름) await caches.delete(이름);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (!저장할_것인가(event.request)) return;   // 목록 밖(누리집 등)은 손대지 않고 그대로 보낸다
  const 열쇠 = 저장_열쇠(event.request);

  // 인터넷에서 받기를 시작한다. 5초가 지나 저장본을 보여 줘도, 늦게 받으면 저장본은 바꿔 둔다
  const 받기 = 인터넷에서_받기(열쇠);
  event.waitUntil(받기.catch(() => {}));

  event.respondWith((async () => {
    let 시계;
    const 늦음 = new Promise(풀기 => { 시계 = setTimeout(() => 풀기("늦음"), 기다리는_시간); });
    try {
      const 먼저 = await Promise.race([받기, 늦음]);
      if (먼저 !== "늦음") {
        if (먼저.ok) return 먼저;
        return (await 저장본_꺼내기(열쇠)) || 먼저;   // 서버가 오류를 주면 저장본, 없으면 그 오류
      }
      // 5초가 지남: 저장본이 있으면 보여 주고, 없으면 계속 기다린다
      return (await 저장본_꺼내기(열쇠)) || (await 받기);
    } catch (오류) {
      // 인터넷이 없음: 저장본을 보여 준다. 저장본도 없으면 브라우저의 연결 오류 화면이 나온다
      const 저장본 = await 저장본_꺼내기(열쇠);
      if (저장본) return 저장본;
      throw 오류;
    } finally {
      clearTimeout(시계);
    }
  })());
});
