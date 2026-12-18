# 이야기섬

이야기섬은 자신의 경험을 말이나 글로 표현하기 어려운 아이가 **일기를 그림으로 남기고, 그 장면을 움직이는 복셀 월드에서 다시 만나는** 서비스입니다.

아이가 짧은 글이나 그림을 보내면 AI가 이전 일기와의 연관성을 살펴보고 장면을 그립니다. 맥락이 부족하면 질문을 하나 건네고, 아이는 답하거나 건너뛸 수 있습니다.

**희·로·애·락 갤러리**에서는 같은 감정의 그림들이 하나의 풍경을 이룹니다. 그림을 누르면 일기 원문을 볼 수 있고, 감정 분류도 바꿀 수 있습니다. 완성된 풍경에 새 그림이 추가되면 AI가 그림을 다시 배치하고 배경과 복셀 월드를 갱신합니다.

## LangChain · LangGraph 구조

[대화형 구조도](langgraph.html) · [PDF](langgraph.pdf) · [SVG](langgraph.svg)

주황색 노드는 AI를 호출합니다. 점선은 사용자 입력으로 이어지는 흐름입니다.

```mermaid
flowchart TD
  subgraph diary["일기 · LangGraph"]
    input(["글 또는 그림"]) --> memory["remember · 이전 일기 조회"]
    memory --> route["route · 사건과 감정 분류"]
    route -->|맥락 부족| question["question · 추가 질문"]
    question -. 답변 .-> memory
    question -. 건너뛰기 .-> confirm["confirm · 현재 내용 확정"]
    route -->|맥락 충분| review["review · 장면 확정"]
    review --> art["illustrate · 장면 그리기"]
    confirm --> art
    art -->|남은 장면 있음| art
    art -->|모두 완성| save["finish_entry · 일기 저장"]
  end

  subgraph gallery["감정 갤러리 · 브라우저와 FastAPI"]
    group["groupScenes · 희로애락으로 묶기"] --> lookup["mood_canvas · 기존 풍경 확인"]
    lookup -->|새 구도 필요| layout["plan_mood · 위치와 크기 결정"]
    layout -. 처음 합치기 .-> paint["paint_mood · 배경 생성"]
    layout -->|완성 후 그림 추가| expand["paint_expansion · 중복 생성 방지"]
    expand --> paint
    lookup -->|저장된 풍경 있음| world{"복셀 월드가 있나요?"}
    paint --> world
  end

  subgraph voxel["복셀 월드 · LangGraph"]
    vision["vision · 그림과 일기 분석"]
    vision --> terrain["terrain · 지형 설계"]
    vision --> models["models · 입체 모형 설계"]
    vision --> motion["motion · 동작 설계"]
    terrain --> assemble["assemble · 월드 조립"]
    models --> assemble
    motion --> assemble
    assemble --> check["review · 원본 그림과 비교"]
    check -->|보정 필요| revise["revise · 위치와 크기 보정"]
    check -->|통과| show(["복셀 월드 재생"])
    revise --> show
  end

  save --> group
  world -->|없음| vision
  world -->|있음| show

  classDef ai fill:#fff0db,stroke:#ea8800,color:#713f12
  class route,art,layout,paint,vision,terrain,models,motion,check ai
```
