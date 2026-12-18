# Moida 서버 브라우저 (2026-12-06): Debian + 가상 화면(Xvfb) + Google Chrome. 화면은 콘솔의 브라우저 메뉴에서 HTTPS로
# (서버가 조종 중계 9223에 붙어 CDP로 그림을 받는다), CDP는 같은 네트워크의 서버 러너에게만 (docker-compose.browser.yml).
# 전에는 neko 이미지의 Chromium이었다. neko의 실시간 영상은 2026-11-14에 지워 화면(X) · supervisord만 남아 있었고,
# Debian Chromium은 브라우저 이름(브랜드) · Widevine이 일반 Chrome과 달라 봇으로 보는 사이트가 있었다. Google Chrome은 2026년부터
# arm64 리눅스판도 공식 저장소에 있어 ARM 서버에서도 그대로 빌드한다 (amd64 · arm64)
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Seoul \
    LANG=ko_KR.UTF-8 \
    LANGUAGE=ko_KR:ko \
    LC_ALL=ko_KR.UTF-8 \
    DISPLAY=:99

# 화면 · 관리 · 한글: Xvfb(가상 화면) · supervisor(죽으면 다시 띄움) · python3(조종 중계 · 상태 검사) · 시간대 · 한국어 로케일 · 글꼴
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       ca-certificates xvfb supervisor python3 tzdata locales \
       fonts-noto-cjk fonts-noto-color-emoji fonts-liberation \
  && sed -i 's/^# *ko_KR.UTF-8/ko_KR.UTF-8/' /etc/locale.gen && locale-gen \
  && ln -sf /usr/share/zoneinfo/Asia/Seoul /etc/localtime && echo Asia/Seoul > /etc/timezone \
  && rm -rf /var/lib/apt/lists/*

# Google Chrome: Google의 공식 apt 저장소. 이 기계의 아키텍처(amd64 · arm64) 판을 받는다.
# 서명 키는 저장소 파일(browser/google-chrome-signing-key.pub, 2026-12-18)이고 apt가 signed-by로 Release 서명을 확인한다.
# 그래서 저장소 주소가 http여도 바꿔치기한 패키지는 깔리지 않는다 (Debian 기본 저장소와 같은 방식). 회사망처럼 https 내려받기가
# 막히거나 가로채이는 곳에서도 빌드되게 키를 내려받지 않고, 주소도 http로 둔다.
# 주 키 지문 EB4C 1BFD 4F04 2F6D DDCC EC91 7721 F63B D38B 4796. Google은 서명 부키를 해마다 더하므로(이 파일의 마지막 부키는 2029-03까지)
# 빌드가 "NO_PUBKEY"로 깨지면 https://dl.google.com/linux/linux_signing_key.pub 를 다시 받아 이 파일을 바꾼다
COPY browser/google-chrome-signing-key.pub /usr/share/keyrings/google-chrome.asc
RUN echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/google-chrome.asc] http://dl.google.com/linux/chrome/deb/ stable main" \
     > /etc/apt/sources.list.d/google-chrome.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends google-chrome-stable \
  && rm -f /etc/apt/sources.list.d/google-chrome.list /etc/cron.daily/google-chrome \
  && rm -rf /var/lib/apt/lists/* \
  && google-chrome-stable --version

# Chrome은 사람 아닌 사용자(chrome, uid 1000 = 러너의 node)로 돈다. 프로필 · 내려받기 자리는 볼륨이 이 권한을 받는다.
# 승인 뒤 파일 넣기는 러너가 내용을 CDP로 보내 함께 보는 폴더가 없다 (2026-12-09, browser-uploads 볼륨을 없앴다)
RUN useradd --create-home --uid 1000 --shell /usr/sbin/nologin chrome \
  && install -d -o chrome -g chrome /home/chrome/profile \
  && install -d -m 0777 /home/chrome/moida-downloads \
  && install -d /var/log/moida-browser \
  && install -d -m 1777 /tmp/.X11-unix

# Chrome을 띄우기 전에 남은 프로필 잠금(Singleton*)을 지운다 (2026-11-18). 프로필은 볼륨이라 컨테이너를 다시 만들면
# 호스트 이름이 바뀌고, 앞 Chrome이 깔끔히 끝나지 못해 잠금이 남아 있으면 Chrome이 "다른 컴퓨터가 쓰는 프로필"로 보고
# 프로세스만 살아 있고 창도 조종 포트(9222)도 열지 않는다. supervisord가 Chrome을 하나만 띄우고 끝난 뒤에만 다시 띄우므로
# 시작할 때 지워도 두 Chrome이 한 프로필을 함께 쓰는 일은 없다. 쿠키 · 로그인은 그대로다.
# 스크립트를 저장소 파일로 두지 않고 여기서 만든다: Windows에서 받은 저장소는 줄바꿈이 CRLF가 되어 셸이 읽지 못한다
RUN printf '%s\n' '#!/bin/sh' \
    'rm -f /home/chrome/profile/SingletonLock /home/chrome/profile/SingletonSocket /home/chrome/profile/SingletonCookie' \
    'exec /usr/bin/google-chrome-stable "$@"' > /usr/local/bin/moida-chrome \
  && chmod 755 /usr/local/bin/moida-chrome

# 정책: CDP 허락(RemoteDebuggingAllowed · DeveloperToolsAvailability 1), 쿠키를 끈 뒤에도 유지(DefaultCookiesSetting 1),
# 내려받기 · 파일 열기 · 확장 프로그램 막기, 이 서버 · compose 서비스 · 메타데이터 이름 막기(URLBlocklist: IP 대역은 적을 수
# 없어 둘러보기는 러너의 프록시가 막는다), 프록시를 거치지 않는 WebRTC UDP 막기. Google Chrome은 /etc/opt/chrome을 읽는다
COPY browser/policies.json /etc/opt/chrome/policies/managed/policies.json
# 조종 중계(2026-11-14): 서버가 콘솔 화면(그림 · 클릭 · 입력) · 세션 지우기를 위해 Chrome에 붙는 길. 127.0.0.1:9222 → 9223
COPY browser/cdp-relay.py /usr/local/lib/moida/cdp-relay.py
# 가상 화면 · Chrome · 조종 중계를 supervisord 하나가 띄운다 (supervisord.conf)
COPY browser/supervisord.conf /etc/supervisor/conf.d/moida-browser.conf

# 상태 검사 (2026-11-28): 서버가 실제로 쓰는 길(조종 중계 9223 → Chrome 9222)로 Chrome의 버전 정보를 받아 본다
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9223/json/version', timeout=4)"

CMD ["/usr/bin/supervisord", "-n", "-c", "/etc/supervisor/supervisord.conf"]
