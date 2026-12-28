"""
PyAutoGUI 成熟方案回放脚本

标准做法：
1. 进程最开头设置 PER_MONITOR_AWARE_V2（确保 GetCursorPos / SetCursorPos 用同一套物理坐标系）
2. 用 pyautogui.click(x, y) 点击（pyautogui 内部处理 DPI）
3. 用 pyautogui.typewrite(text) 输入

用法：
  python replay_pyautogui.py <actions.json>
  或直接命令行测试：
  python replay_pyautogui.py --test
"""

import sys
import json
import ctypes
import math
import random
import time
from ctypes import wintypes

# ===== 第 1 步：DPI 感知设置（PyAutoGUI / pynput / pywinauto 标准做法）=====
# 这行必须在 import pyautogui 之前调，确保进程是 PER_MONITOR_AWARE_V2
# 这样 GetCursorPos / SetCursorPos / uiohook 上报的坐标都是物理像素，不会乱飘
try:
    # -4 = DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    print("[DPI] PER_MONITOR_AWARE_V2 设置成功")
except Exception as e:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        ctypes.windll.user32.SetProcessDPIAware()
    print(f"[DPI] 回退设置 DPI 感知: {e}")

import pyautogui

# PyAutoGUI 默认有 0.1s 停顿，关掉加快回放速度
pyautogui.PAUSE = 0.05
# 防止 pyautogui 触发 FAILSAFE（鼠标移到左上角会抛异常）
pyautogui.FAILSAFE = False

user32 = ctypes.windll.user32

_MOUSE_FLAGS = {
    "left": (0x0002, 0x0004),
    "right": (0x0008, 0x0010),
    "middle": (0x0020, 0x0040),
}


def _get_cursor_pos():
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return pt.x, pt.y


def _set_cursor_pos(x, y):
    user32.SetCursorPos(int(round(x)), int(round(y)))


def human_move_to(x, y, duration=None):
    """沿带缓动的贝塞尔曲线移动鼠标，模拟人工移动轨迹，而不是瞬移。"""
    sx, sy = _get_cursor_pos()
    tx, ty = int(round(x)), int(round(y))
    dx, dy = tx - sx, ty - sy
    dist = math.hypot(dx, dy)
    if dist < 3:
        _set_cursor_pos(tx, ty)
        return

    if duration is None:
        duration = max(0.18, min(1.1, dist / 1800.0 + random.uniform(0.08, 0.2)))

    # 轻微弧度控制点，让轨迹有自然弯曲而不是一条直线
    bend = 0.0 if dist < 30 else random.uniform(-0.12, 0.12) * dist
    nx, ny = -dy / dist, dx / dist
    c1x, c1y = sx + dx * 0.3 + nx * bend, sy + dy * 0.3 + ny * bend
    c2x, c2y = sx + dx * 0.7 + nx * bend, sy + dy * 0.7 + ny * bend

    steps = max(10, min(60, int(dist / 12)))
    frame = max(0.008, duration / steps)
    for i in range(1, steps + 1):
        t = i / steps
        # easeInOutCubic：慢起、加速、慢停
        e = 4 * t * t * t if t < 0.5 else 1 - pow(-2 * t + 2, 3) / 2
        inv = 1 - e
        bx = inv**3 * sx + 3 * inv * inv * e * c1x + 3 * inv * e * e * c2x + e**3 * tx
        by = inv**3 * sy + 3 * inv * inv * e * c1y + 3 * inv * e * e * c2y + e**3 * ty
        _set_cursor_pos(bx, by)
        time.sleep(frame)
    _set_cursor_pos(tx, ty)


def human_click(x, y, button="left", clicks=1):
    """移动到目标后带按压时长地点击，模拟人工点击节奏。"""
    human_move_to(x, y)
    time.sleep(random.uniform(0.04, 0.1))
    down, up = _MOUSE_FLAGS.get(str(button).lower(), _MOUSE_FLAGS["left"])
    for i in range(max(1, int(clicks))):
        user32.mouse_event(down, 0, 0, 0, 0)
        time.sleep(random.uniform(0.05, 0.09))
        user32.mouse_event(up, 0, 0, 0, 0)
        if i < clicks - 1:
            time.sleep(random.uniform(0.08, 0.13))


def replay_actions(actions):
    """回放动作列表"""
    for i, action in enumerate(actions):
        action_type = action.get("type")
        data = action.get("data", {})

        if action_type == "click":
            x = data.get("x")
            y = data.get("y")
            button = data.get("button", "left")
            click_count = data.get("clickCount", 1)
            if x is not None and y is not None:
                print(f"[动作 {i}] 点击 ({x}, {y}) {button} x{click_count}")
                human_click(x, y, button=button, clicks=click_count)
            else:
                print(f"[动作 {i}] 点击但缺少坐标: {data}")

        elif action_type == "move":
            x = data.get("x")
            y = data.get("y")
            if x is not None and y is not None:
                print(f"[动作 {i}] 移动 ({x}, {y})")
                human_move_to(x, y)

        elif action_type == "type":
            text = data.get("text", "")
            print(f"[动作 {i}] 输入: {text[:30]}...")
            pyautogui.typewrite(text, interval=0.02)

        elif action_type == "scroll":
            amount = data.get("amount", 0)
            print(f"[动作 {i}] 滚轮: {amount}")
            pyautogui.scroll(amount)

        elif action_type == "wait":
            ms = data.get("ms", 500)
            print(f"[动作 {i}] 等待 {ms}ms")
            pyautogui.sleep(ms / 1000)

        else:
            print(f"[动作 {i}] 未知类型: {action_type}")


def test_dpi():
    """测试 DPI 感知是否生效"""
    print("=== DPI 测试 ===")

    # 测试 1：读取当前鼠标位置
    pos = pyautogui.position()
    print(f"当前鼠标位置: ({pos.x}, {pos.y})")

    # 测试 2：移动到屏幕物理边缘
    pyautogui.moveTo(1901, 15)
    pyautogui.sleep(0.3)
    pos = pyautogui.position()
    print(f"设置 (1901, 15) -> 实际 ({pos.x}, {pos.y})")

    if abs(pos.x - 1901) < 5 and abs(pos.y - 15) < 5:
        print("✓ DPI 感知正确，坐标精确命中")
    else:
        print("✗ 坐标偏移，DPI 感知可能有问题")

    # 测试 3：测试 deepseek 流程的所有坐标
    print("\n=== deepseek 流程坐标测试 ===")
    test_coords = [
        (498, 506), (856, 220), (1388, 186), (937, 70),
        (862, 352), (245, 385), (144, 845), (630, 22), (1901, 15),
    ]
    for i, (x, y) in enumerate(test_coords):
        pyautogui.moveTo(x, y)
        pyautogui.sleep(0.2)
        pos = pyautogui.position()
        diff = abs(pos.x - x) + abs(pos.y - y)
        status = "✓" if diff < 5 else "✗"
        print(f"节点 {i}: 设置 ({x}, {y}) -> 实际 ({pos.x}, {pos.y}) 偏移 {diff}px {status}")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--test":
        test_dpi()
    elif len(sys.argv) > 1:
        # 从 JSON 文件回放
        with open(sys.argv[1], "r", encoding="utf-8") as f:
            actions = json.load(f)
        replay_actions(actions)
    else:
        print("用法:")
        print("  python replay_pyautogui.py --test          # DPI 测试")
        print("  python replay_pyautogui.py actions.json    # 回放动作列表")
