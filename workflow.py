"""Shared model configuration and structured output for the studio."""
import os

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI

CHAT = os.getenv("STORY_MODE") == "chat"
LIVE = os.getenv("STORY_MODE", "auto") != "demo" and bool(os.getenv("OPENAI_API_KEY", "").strip())
MODEL = os.getenv("OPENAI_MODEL", "gpt-4.1-mini")


def structured(schema, instruction, content):
    model = ChatOpenAI(model=MODEL, timeout=55, max_retries=1, use_responses_api=False)
    return model.with_structured_output(schema, method="json_schema", strict=True).invoke(
        [SystemMessage(content=instruction), HumanMessage(content=content)]
    )
