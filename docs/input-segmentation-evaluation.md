# 생성 후 평가와 공유 원본 추출본

처리 순서는 생성 목록의 일괄 생성 → 생성 결과 R2·히스토리 DB 저장 → 원본 segmentation → 추출 PNG R2 저장 → 결과 이미지 DB 연결 → Fidelity/BF/TQ 평가 → 점수 DB 저장이다. 화면에는 segmentation 영역·이미지·진행 문구를 추가하지 않는다. 재생성은 새 결과 저장 후 같은 평가 경로를 사용하고, 재평가는 기존 저장 결과를 대상으로 수행한다.

`input_segmentations`는 원본 asset·범주·추출 방식·파이프라인 버전별 캐시다. `segmented_asset_id`가 R2 추출 PNG의 `assets` 행을 참조한다. 생성된 이미지의 `assets.input_segmentation_asset_id`는 그 PNG를 직접 참조하며, 여러 결과가 같은 PNG를 공유한다. 원본 업로드 파일은 변경하지 않는다.

동일 서버 내 진행 중 요청은 하나의 Promise를 공유한다. 서버 인스턴스 간에는 service_role 전용 claim RPC와 4분 lease를 사용한다. 비정상 종료된 작업은 lease 만료 후 재시도 가능하다. 완료는 run_id로 보호하며 이전 작업이 최신 실행을 덮어쓰지 못한다. R2 저장 실패·빈 마스크·추출 실패는 생성 이미지를 삭제하거나 생성 실패로 바꾸지 않는다. 추출본을 사용하는 Fidelity만 실패 사유와 함께 평가 불가로 기록하고, 전체 이미지를 사용하는 BF와 TQ는 그대로 평가한다.

## Python 연동 규격

- 원본 추출: `POST /api/v1/segmentation/segment`, multipart `image`, `label`(제품 범주), `method`(`mobile_sam` 기본 또는 `rembg`). 응답은 알파를 가진 PNG다.
- Fidelity: `POST /api/v1/cut-evaluation/fidelity/predict`, multipart `original_image`는 추출 PNG 원본 바이트, `generated_image`는 **segmentation하지 않은 생성 결과**, `category`는 제품 범주다.
- **`original_is_segmented` 옵션은 사용하지 않는다. Python Fidelity 서버는 받은 두 이미지에 추가 segmentation을 수행하지 않고 평가한다.**
- BF와 TQ는 기존 입력 규격을 유지한다. 추출에 성공하면 생성 결과와 추출본의 DB 연결이 완료된 뒤 지표 호출을 시작한다. 추출에 실패하면 연결 없이 BF와 TQ만 호출한다.
- 세 지표의 HTTP 호출·응답 검증은 `system/server/cut-evaluation-client.ts`를 공유하며, 결과 타입은 `system/create/metric-evaluation.ts`의 `MetricEvaluation`이다.

당시 Swagger는 Fidelity가 양쪽 이미지를 segmentation한다고 설명했으나, 사용자와 합의한 새 서버 계약은 위와 같다. 원격 Python 구현은 별도 서버에서 반영한다.

`INPUT_SEGMENTATION_METHOD`로 추출 방식을, `INPUT_SEGMENTATION_VERSION`으로 캐시 버전을 지정한다. 기본 버전은 `segmentation-v1`이다. 서버 추출 모델·전처리를 바꾸면 버전도 변경해 기존 캐시와 구분한다.

마이그레이션: `20261127020000_input_segmentations.sql`. `supabase/tests/input_segmentations.sql`은 공유 연결·중복 요청·오래된 실행 차단을 롤백 트랜잭션으로 검증한다.
