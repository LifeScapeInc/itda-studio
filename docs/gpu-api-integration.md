# GPU API 연동 (2026-11-30)

## 환경 설정

로컬 `npm run dev`는 기존 GPU 개발 서버를 사용한다. `.env.local`:

```dotenv
CUT_EVALUATION_BASE_URL=http://localhost:8000
NEXT_PUBLIC_CUT_EVALUATION_BASE_URL=/gpu-dev
```

공개 URL이 없는 개발 환경도 `/gpu-dev`를 기본으로 사용한다. 개발 전용 rewrite가 같은 origin에서 GPU 서버로 전달하므로 FastAPI CORS 변경이나 RSA 키가 필요 없다. 개발 프록시의 타임아웃은 180초, 요청 본문 한도는 32MB이다. 프록시에 도달하기 전 Studio 로그인 쿠키를 검증한다. 개발 프록시만 `credentials: same-origin`이며 GPU 운영 직접 요청은 `credentials: omit`이다.

Vercel 운영 환경:

```dotenv
CUT_EVALUATION_BASE_URL=https://adarefsr-gpu.adarefsr-gpu-worker.workers.dev
NEXT_PUBLIC_CUT_EVALUATION_BASE_URL=https://adarefsr-gpu.adarefsr-gpu-worker.workers.dev
GPU_JWT_PRIVATE_KEY=<안전한 경로로 전달받은 RSA 개인키 PEM>
```

기존 `STUDIO_AUTH_SECRET`, 로그인 설정, Supabase·R2 서버 환경변수도 그대로 필요하다. 개인키는 Vercel Sensitive 서버 변수에만 등록한다. 실제 키를 Git·로그·채팅이나 `NEXT_PUBLIC_*`에 기록하지 않는다. PKCS#1/PKCS#8 및 이스케이프된 `\n` PEM을 지원한다. RSA 키 크기는 최소 2048비트이며 GPU 서버 공개키와 일치해야 한다. 개인키 생성·교체·배포 환경 설정은 이 변경에서 수행하지 않았다.

`NEXT_PUBLIC_*` 변경은 재빌드/재배포가 필요하다. `/gpu-dev` rewrite와 무인증 HTTP 호출은 `NODE_ENV=development`에만 활성화된다. 운영 키가 없으면 인증을 생략하지 않고 오류를 반환한다. 운영 브라우저 URL도 명시적으로 설정해야 한다.

## 인증

`POST /api/gpu-token`은 기존 세션과 동일 origin을 검사하고 `{ token, expiresAt }`을 `Cache-Control: no-store`로 반환한다. 서명은 Node crypto의 RS256이며 별도 의존성은 없다.

- `iss=itda-studio`, `aud=adarefsr-gpu`, `sub=studio-session`, `scope=gpu:access`
- `iat=현재 Unix 초-5`, `exp=iat+300`
- 사용자·워크스페이스 클레임은 넣지 않는다. 현재 로그인은 공용 비밀번호이다.

브라우저 토큰은 모듈 메모리에만 보관하며 만료 60초 전 갱신한다. 동시 발급 요청을 합치고 GPU 401은 토큰을 갱신하여 한 번만 재시도한다. 발급 API 401은 로그인 화면으로 이동한다. 503은 1초·2초 지연 후 최대 두 번 재시도한다. 네트워크/CORS, 502, 503은 사용자용 메시지로 변환한다. GPU 요청 타임아웃은 각 시도 180초다.

서버의 브랜드 분석 시작·조회와 기존 서버 평가 경로도 같은 서명 함수를 사용한다. 서버 간 요청에는 Origin을 넣지 않는다. 브라우저 CORS는 GPU 담당자가 관리하며 현재 운영 origin은 `https://itda-ai-studio.vercel.app`이다(Vercel 프로젝트 이름 변경 전 주소는 `https://itda-studio-v2-1.vercel.app`). 운영 주소가 바뀌면 GPU Worker 허용 목록에도 새 origin을 추가해야 하며, 빠지면 브라우저의 평가 요청이 CORS preflight에서 차단된다(Worker가 400, `Access-Control-Allow-Origin` 없음). 미리보기 주소도 GPU 서버 허용 목록에 정확한 origin을 추가해야 한다. Studio 토큰 API는 요청한 배포 자체의 origin과 일치하는 요청만 받는다.

## 평가와 저장 순서

1. 기존처럼 전체 생성 결과를 R2·DB에 먼저 저장한다. 이미 완료된 이미지는 평가를 기다리지 않고 표시한다.
2. 브라우저가 `POST /api/evaluate/prepare`로 저장된 asset 경로와 범주·브랜드만 전달한다.
3. Next가 같은 워크스페이스의 원본·생성 관계와 브랜드를 검증하고 기존 `studio_claim_input_segmentation`으로 공유 캐시를 확인한다.
4. 캐시가 없을 때만 브라우저가 GPU segmentation에 직접 multipart 업로드한다. 같은 입력/범주에 대한 다른 작업은 준비를 기다린다.
   - 기다리는 동안에는 `POST /api/evaluate/segmentation/status`에 `prepare`가 발급한 서명 문맥만 보낸다. 서버는 자산·생성 관계·브랜드 검증을 반복하지 않고 claim RPC만 다시 호출하며, 준비가 끝나면 이 생성 결과를 연결한다.
   - 같은 탭에서 같은 원본·범주를 기다리는 컷은 하나의 poller를 공유한다. 간격은 1.5·3·5·8초 이후 10초로 늘어나며, 나머지 컷은 결과를 기다린 뒤 한 번만 확인해 자신을 연결한다.
5. 투명 PNG를 재인코딩하지 않고 `PUT /api/evaluate/segmentation`에 1MiB 조각으로 전송한다. 각 조각은 기존 R2 버킷의 임시 경로에 저장된다. `POST` 완료 요청에서 서버가 PNG·alpha·크기를 검증하고 정식 asset 등록 → 기존 finish RPC → generated asset 연결을 수행한다.
6. 브라우저가 Fidelity·TQ·BF multipart를 GPU에 직접 전송한다. Fidelity만 segmented 원본을 사용하고, TQ는 전체 원본과 결과를 사용한다. BF는 브랜드가 지정된 경우에만 호출한다. segmentation 실패 시 Fidelity만 unavailable, TQ/BF는 계속 실행한다.
7. `POST /api/evaluate/results`로 작은 점수 JSON을 Next에 전달한다. 서버는 `prepare`에서 검증한 서명 평가 문맥(30분 만료)과 워크스페이스·점수 범위를 확인하고, Fidelity 점수가 있으면 추출본 연결을 확인한 뒤 기존 `image_evaluations`에 저장한다. 원본/결과 관계 조회는 반복하지 않으며 자산 외래 키가 저장을 보호한다.

원본/결과는 브라우저에서 EXIF 방향을 적용하고 최대 2048px의 흰 배경 sRGB PNG로 준비한다. segmented 원본은 투명도를 보존한 원본 PNG 그대로 사용한다. 재평가는 같은 캐시·연결을 재사용한다.

브라우저가 평가 결과를 전달하는 방식이므로 점수 자체에 GPU 서버의 암호학적 서명은 없다. 현재 공용 로그인에서 인증된 클라이언트를 신뢰하는 문서의 전제에 따른다. 향후 점수 위변조 방지가 필요하면 GPU 서버의 서명된 결과 또는 서버 콜백이 필요하다.

파일 전체를 Next 요청에 넣지 않으므로 4.5MB보다 큰 이미지 쌍도 GPU에 직접 전송된다. segmentation 결과만 DB/R2 등록을 위해 1MiB씩 전송한다. R2 CORS나 공개 버킷을 추가하지 않으며 R2/Supabase 비밀키는 계속 서버에만 존재한다. 파일 다운로드는 기존 인증된 asset 스트림 경로를 사용한다.

임시 파일은 성공/오류 완료 시 삭제된다. 탭 강제 종료·연결 단절로 완료 요청 자체가 오지 않으면 임시 조각이 남을 수 있으므로 운영에서는 R2의 정확한 prefix `gpu-transfers/`에만 1일 만료 규칙을 추가하는 것을 권장한다. 정식 이미지 경로 `workspaces/`에는 이 만료 규칙을 적용하지 않는다.

## 현재 사용하지 않는 API

현재 Studio에는 AdaRefSR 추론 화면이나 BF 참조 파일 업로드 호출이 없다. 이를 임의로 추가하지 않았다. 이후 구현 시 공통 `gpuFetch`를 사용하고 이미지 응답은 `response.blob()` → `URL.createObjectURL()`로 표시한 뒤 해제한다. 보호된 GPU 이미지를 `<img src="GPU URL">`로 직접 연결하지 않는다.

## 검증 범위

자동 테스트는 JWT 서명/클레임, 세션·origin 거부, 토큰 갱신, 로컬 무토큰 프록시, 대용량 직접 평가, segmentation 캐시/투명도/저장 순서, 제한 초과 및 잘못된 평가 문맥을 확인한다. 기존 생성·재평가 순서 테스트도 유지한다.

운영 검증에는 실제 개인키를 Vercel에 등록하고 재배포한 뒤 허용된 운영 origin에서 GPU 요청이 Worker로 직접 전송되는지, 실제 Fidelity/TQ/BF 응답과 DB 갱신을 확인해야 한다. 미리보기 CORS, 실제 장시간 추론, 운영 서버가 꺼졌을 때 502 확인은 해당 환경에서 수행한다. 이 코드 변경 자체는 배포하거나 GPU/R2 정책을 바꾸지 않는다.
