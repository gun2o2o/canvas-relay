"""Server-only model configuration and shared LangChain requests."""

import json
import os
from contextlib import contextmanager

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from openai import AuthenticationError, OpenAIError, PermissionDeniedError, RateLimitError

from bridge import BridgeError


def resolve_mode(requested: str, has_key: bool) -> str:
    """Choose exactly one provider at startup. Explicit modes never fall back."""
    mode = requested.strip().lower() or "auto"
    if mode == "auto":
        return "openai" if has_key else "chat"
    if mode not in {"openai", "chat", "demo"}:
        raise ValueError("STORY_MODE는 auto, openai, chat, demo 중에서 선택해 주세요.")
    if mode == "openai" and not has_key:
        raise ValueError("STORY_MODE=openai를 사용하려면 OPENAI_API_KEY를 설정해 주세요.")
    return mode


MODE = resolve_mode(os.getenv("STORY_MODE", "auto"), bool(os.getenv("OPENAI_API_KEY", "").strip()))
CHAT = MODE == "chat"
LIVE = MODE == "openai"
MODEL = os.getenv("OPENAI_MODEL") or "gpt-4.1-mini"
IMAGE_MODEL = os.getenv("ILLUSTRATION_MODEL") or "gpt-image-1.5"
TRANSCRIPTION_MODEL = os.getenv("TRANSCRIPTION_MODEL") or "gpt-4o-mini-transcribe"


@contextmanager
def api_errors():
    """Keep provider error bodies out of persistent diary errors and logs."""
    try:
        yield
    except AuthenticationError:
        raise BridgeError("서버의 OpenAI API 키를 확인해 주세요.") from None
    except PermissionDeniedError:
        raise BridgeError("OpenAI 프로젝트의 모델 사용 권한을 확인해 주세요.") from None
    except RateLimitError:
        raise BridgeError(
            "OpenAI 사용 한도와 잔액을 확인하고 잠시 후 다시 시도해 주세요."
        ) from None
    except OpenAIError:
        raise BridgeError("OpenAI 요청에 실패했어요. 모델 설정과 연결을 확인해 주세요.") from None


def analyze(schema, instruction: str, context: dict, *images: str | None):
    """Send a JSON record and optional image data URLs as one user message."""
    content = [{"type": "text", "text": json.dumps(context, ensure_ascii=False)}]
    content.extend(
        {"type": "image_url", "image_url": {"url": image, "detail": "high"}}
        for image in images
        if image
    )
    return structured(schema, instruction, content)


def structured(schema, instruction, content):
    with api_errors():
        model = ChatOpenAI(model=MODEL, timeout=120, max_retries=1, use_responses_api=False)
        chain = model.with_structured_output(schema, method="json_schema", strict=True)
        return chain.invoke([SystemMessage(content=instruction), HumanMessage(content=content)])
