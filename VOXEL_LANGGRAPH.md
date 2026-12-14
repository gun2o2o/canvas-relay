# 이야기섬 · 복셀 월드 실행 그래프

[대화형 HTML](voxel-langgraph.html) · [발표용 SVG](output/playwright/voxel-langgraph.svg) · [주간 그림 B와 C 비교](output/playwright/voxel-01-weekly-bc.mp4) · [동물 움직임](output/playwright/voxel-02-animal-motion.mp4)

## 완성된 감정 그림 · 타입 B

[서버 그래프](voxel_agent.py)와 [브라우저 재생기](static/voxel/agent.js)를 사용합니다. 배경과 소재를 합성한 그림 및 해당 문장을 채팅 작업자 또는 설정한 OpenAI 모델에 전달합니다. 설계 요청은 총 5건입니다. 하나의 채팅 작업자는 병렬 분기의 요청도 순서대로 처리합니다.

```mermaid
flowchart TD
    S([START]) --> V["vision · 원본과 일기 해석"]
    V --> T["terrain · 지형과 색"]
    V --> M["models · 입체 블록과 관절"]
    V --> A["motion · 행동과 대상"]
    T & M & A --> B["assemble · 좌표 검증과 정지 화면 렌더링"]
    B --> R["review · 원본과 렌더 비교"]
    R -->|좌표 수정 필요| X["revise · 배치와 크기 수정"]
    R -->|유지| E([END])
    X --> E
    classDef ai fill:#f1efff,stroke:#7d68c8,color:#392779
    class V,T,M,A,R ai
```

완료 시 SQLite의 `voxel_islands`에 그림 버전별 장면 JSON, 미리보기와 검토 결과를 저장합니다. 브라우저는 저장된 블록과 동작을 WebGL로 재생합니다. 검토는 정지 화면 기준이며 움직임 자체를 영상으로 재검토하지 않습니다. 생성 실패 시 로컬 미리보기로 전환하고 월드 아래에서 다시 연결할 수 있습니다.

## 1. 로컬 미리보기 · 미완성 그림 및 개별 작품

[분석 요청과 그래프 정의](voxel_vision.py) · [생물 목록과 동작 검증](voxel_motion.py)

보라색 노드에서 로컬 AI 모델을 실행합니다. 같은 원본의 분석 결과가 메모리에 남아 있으면 `analyze_bytes`가 그래프를 생략하고 저장한 결과를 반환합니다.

```mermaid
flowchart TD
    S([START]) --> decode["decode<br/>원본과 투명도 읽기"]
    decode --> estimate_depth["estimate_depth<br/>상대 깊이 추정 · Depth Anything V2"]
    estimate_depth --> segment["segment<br/>지형과 물체 분리 · DETR"]
    segment --> world_builder["world_builder<br/>생물별 위치와 주변 지형 정리"]
    world_builder -->|생물 있음| motion_director["motion_director<br/>생물별 동작 선택 · CLIP"]
    world_builder -->|생물 없음| pack_grid["pack_grid<br/>분석 지도와 동작 계획 직렬화"]
    motion_director --> validate_motion["validate_motion<br/>종류별 허용 동작 검증"]
    validate_motion --> pack_grid
    pack_grid --> E([END])
    classDef ai fill:#f1efff,stroke:#7d68c8,color:#392779
    class estimate_depth,segment,motion_director ai
```

## 2. 동작 판단 · LangChain

[`motion_director` 안에서 실행하는 DIRECTOR 체인](voxel_motion.py)입니다. 생물을 최대 6개씩 묶어 처리합니다.

```mermaid
flowchart LR
    C["crop_actors<br/>생물 주변 원본 잘라내기"] --> I["infer_actions<br/>이미지와 동작 설명 비교 · CLIP"]
    I --> A["choose_actions<br/>종류별 후보에서 동작 선택"]
    A --> O(["choices<br/>생물 ID별 동작"])
    classDef ai fill:#f1efff,stroke:#7d68c8,color:#392779
    class I ai
```

동작 분석에 실패하거나 허용 범위 밖의 동작을 받으면 `validate_motion`이 해당 종류의 기본 동작을 적용합니다.

## 3. 모형과 움직임 · 브라우저

[원본 색상과 마스크](static/voxel/painting.js) · [타입 전환](static/voxel/world.js) · [입체 모형](static/voxel/diorama.js) · [경로와 자세](static/voxel/motion.js) · [WebGL 렌더러](static/voxel/renderer.js)

```mermaid
flowchart TD
    U["unpack<br/>분석 결과 읽기"] --> O["overlayMasks<br/>저장된 장면 윤곽 보완"]
    O --> F["finePalette<br/>정밀 색상 읽기"]
    F --> T["switchType<br/>표현 방식 선택"]
    T -->|타입 A| A["makeScene<br/>원본 구도와 깊이 유지"]
    T -->|타입 B 또는 C| D["makeDiorama<br/>물체별 입체 모형과 지형 구성"]
    D -->|타입 B| B["modelFor<br/>기본 모형"]
    D -->|타입 C| C["fineModel<br/>정밀 모형"]
    B --> P["planMotion<br/>지형과 장애물을 고려한 경로"]
    C --> P
    P --> M["animate<br/>시간에 따른 움직임 계산"]
    A --> M
    M -->|B 또는 C의 생물| K["pose<br/>위치와 방향, 보폭 계산"]
    K --> R["draw<br/>WebGL 2 화면 출력"]
    M -->|그 외| R
```

타입을 바꿀 때는 서버에 다시 요청하지 않습니다. 브라우저가 같은 분석 결과와 재생 시각으로 화면을 다시 그립니다.
