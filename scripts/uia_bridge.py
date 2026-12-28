"""
UIA 桥接脚本（Node 子进程调用）

用法：
  python uia_bridge.py <command> [args...]

命令：
  inspect <x> <y>
      在屏幕物理坐标 (x, y) 处反查 UIA 控件，输出 JSON：
      {
        "found": true,
        "controlType": "button",
        "name": "确定",
        "automationId": "btnOK",
        "className": "Button",
        "windowTitle": "记事本",
        "windowClassName": "Notepad",
        "boundingRect": {"left":..,"top":..,"right":..,"bottom":..}
      }
      找不到或失败时输出 {"found": false}。

  invoke <automationId> <name> <controlType>
      按 automationId（优先）或 name+controlType 查找控件并执行 InvokePattern。
      输出 {"ok": true} 或 {"ok": false}。

  setvalue <automationId> <name> <controlType> <text>
      按 locator 查找 edit 控件并写入文本（ValuePattern）。
      输出 {"ok": true} 或 {"ok": false}。

  toggle <automationId> <name> <controlType>
      按 locator 查找 checkbox 并切换状态（TogglePattern）。

  select <automationId> <name> <controlType>
      按 locator 查找 listitem/radiobutton/tab 并选中（SelectionItemPattern）。

设计：
- 所有命令只输出一行 JSON 到 stdout，Node 侧直接 parse。
- 任何异常都被捕获并输出 {"found": false} / {"ok": false}，绝不抛栈。
"""

import sys
import json
import ctypes
import math
import random
import time
from ctypes import wintypes

# ---- 强制 DPI 感知，确保坐标是物理像素 ----
try:
    # PER_MONITOR_AWARE_V2 = -4
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

import uiautomation as auto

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


def _human_move_to(x, y):
    """沿带缓动的贝塞尔曲线移动鼠标，模拟人工移动轨迹，而不是瞬移。"""
    sx, sy = _get_cursor_pos()
    tx, ty = int(round(x)), int(round(y))
    dx, dy = tx - sx, ty - sy
    dist = math.hypot(dx, dy)
    if dist < 3:
        _set_cursor_pos(tx, ty)
        return

    duration = max(0.18, min(0.9, dist / 1800.0 + random.uniform(0.08, 0.2)))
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


def _human_click_at(x, y, button="left"):
    """移动到目标后带按压时长地点击，模拟人工点击节奏。"""
    _human_move_to(x, y)
    time.sleep(random.uniform(0.04, 0.09))
    down, up = _MOUSE_FLAGS.get(button, _MOUSE_FLAGS["left"])
    user32.mouse_event(down, 0, 0, 0, 0)
    time.sleep(random.uniform(0.05, 0.09))
    user32.mouse_event(up, 0, 0, 0, 0)


def _rect_to_dict(control):
    try:
        r = control.BoundingRectangle
        return {
            "left": r.left,
            "top": r.top,
            "right": r.right,
            "bottom": r.bottom,
        }
    except Exception:
        return None


def _top_level_window(control):
    """向上遍历找到所属顶层窗口"""
    try:
        parent = control.GetTopLevelControl()
        if parent:
            return parent
    except Exception:
        pass
    # fallback：遍历父级
    try:
        node = control
        for _ in range(20):
            node = node.GetParentControl()
            if not node:
                break
            if node.ControlTypeName == "WindowControl":
                return node
    except Exception:
        pass
    return None


def cmd_inspect(x: int, y: int):
    try:
        control = auto.ControlFromPoint(x, y)
        if not control:
            print(json.dumps({"found": False}))
            return

        # 跳过空 pane/window
        ctype = control.ControlTypeName or ""
        name = control.Name or ""
        aid = control.AutomationId or ""

        if not name and not aid and ctype in ("PaneControl", "WindowControl"):
            # 尝试往子级找最近的可交互控件
            child = control.GetFirstChildControl()
            depth = 0
            while child and depth < 5:
                if child.Name or child.AutomationId:
                    control = child
                    ctype = child.ControlTypeName or ""
                    name = child.Name or ""
                    aid = child.AutomationId or ""
                    break
                child = child.GetNextSiblingControl()
                depth += 1

        rect = _rect_to_dict(control)

        win_title = ""
        win_class = ""
        top = _top_level_window(control)
        if top:
            win_title = top.Name or ""
            win_class = top.ClassName or ""

        # 把 ControlTypeName（如 "ButtonControl"）映射成短标识
        short = ctype.replace("Control", "").lower()

        result = {
            "found": True,
            "controlType": short,
            "name": name,
            "automationId": aid,
            "className": control.ClassName or "",
            "windowTitle": win_title,
            "windowClassName": win_class,
            "boundingRect": rect,
        }
        print(json.dumps(result, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"found": False, "error": str(e)}))


# controlType 短标识映射回 uiautomation 的类名
_CONTROL_TYPE_MAP = {
    "button": "ButtonControl",
    "edit": "EditControl",
    "menuitem": "MenuItemControl",
    "checkbox": "CheckBoxControl",
    "combobox": "ComboBoxControl",
    "listitem": "ListItemControl",
    "label": "TextControl",
    "text": "TextControl",
    "radiobutton": "RadioButtonControl",
    "tab": "TabItemControl",
    "tabitem": "TabItemControl",
    "treeitem": "TreeItemControl",
    "datagrid": "DataGridControl",
    "dataitem": "DataItemControl",
    "hyperlink": "HyperlinkControl",
    "slider": "SliderControl",
    "spinner": "SpinnerControl",
    "progressbar": "ProgressBarControl",
    "image": "ImageControl",
    "window": "WindowControl",
}


def _identity_ok(control, class_name="", window_class_name="", window_title=""):
    """校验候选控件是否与录制时同一控件/同一窗口，过滤同名提示浮窗等干扰。"""
    try:
        if class_name and (control.ClassName or "") != class_name:
            return False
        if window_title or window_class_name:
            top = _top_level_window(control)
            if top:
                if window_class_name and (top.ClassName or "") != window_class_name:
                    return False
                if window_title and (top.Name or "") != window_title:
                    return False
        return True
    except Exception:
        return True


def _search_in_scope(scope, automation_id, name, control_type,
                     class_name="", window_class_name="", window_title=""):
    if automation_id:
        try:
            by_id = scope.Control(AutomationId=automation_id, searchDepth=30)
            if by_id.Exists(1.0):
                # Exists 后对象仍是基类 Control，转换后才能调用具体 Pattern。
                control = auto.Control.CreateControlFromControl(by_id)
                if _identity_ok(control, class_name, window_class_name, window_title):
                    return control
        except Exception:
            pass

    if name:
        ct_name = _CONTROL_TYPE_MAP.get(control_type)
        try:
            if ct_name:
                by_name = scope.Control(ControlTypeName=ct_name, Name=name, searchDepth=30)
            else:
                by_name = scope.Control(Name=name, searchDepth=30)
            if by_name.Exists(1.0):
                control = auto.Control.CreateControlFromControl(by_name)
                if _identity_ok(control, class_name, window_class_name, window_title):
                    return control
        except Exception:
            pass
    return None


def _find_control(automation_id: str, name: str, control_type: str,
                  window_title="", class_name="", window_class_name=""):
    """按 automationId（优先）或 name+controlType 查找，并优先在录制时所属窗口内定位。"""
    desktop = auto.GetRootControl()

    # 优先在录制时所属顶层窗口内查找，避免同名控件（如任务栏开始按钮的悬浮提示 tooltip）误匹配
    if window_class_name or window_title:
        scope = None
        try:
            kwargs = {}
            if window_class_name:
                kwargs["ClassName"] = window_class_name
            else:
                kwargs["Name"] = window_title
            found_window = desktop.Control(searchDepth=3, **kwargs)
            if found_window.Exists(1.0):
                scope = auto.Control.CreateControlFromControl(found_window)
        except Exception:
            scope = None
        if scope is not None:
            hit = _search_in_scope(
                scope, automation_id, name, control_type,
                class_name, window_class_name, window_title
            )
            if hit:
                return hit

    return _search_in_scope(
        desktop, automation_id, name, control_type,
        class_name, window_class_name, window_title
    )


def _control_click_point(control, relative_x=0.5, relative_y=0.5):
    """按控件当前包围矩形与录制相对比例计算点击坐标；无有效矩形时返回 None。"""
    try:
        r = control.BoundingRectangle
        w = r.right - r.left
        h = r.bottom - r.top
        if w <= 0 or h <= 0:
            return None
        ratio_x = max(0.0, min(1.0, float(relative_x)))
        ratio_y = max(0.0, min(1.0, float(relative_y)))
        return r.left + w * ratio_x, r.top + h * ratio_y
    except Exception:
        return None


def _approach_control(control, relative_x=0.5, relative_y=0.5):
    """先把鼠标沿自然轨迹移动到控件上的点击位置，再执行 UIA 动作。"""
    point = _control_click_point(control, relative_x, relative_y)
    if point:
        _human_move_to(point[0], point[1])
        time.sleep(random.uniform(0.03, 0.08))
    return point


def _click_current_bounds(control, relative_x=0.5, relative_y=0.5):
    """Pattern 不可用时，按录制相对位置点击控件当前包围矩形。"""
    point = _control_click_point(control, relative_x, relative_y)
    if point:
        _human_click_at(point[0], point[1])
        return point
    ratio_x = max(0.0, min(1.0, float(relative_x)))
    ratio_y = max(0.0, min(1.0, float(relative_y)))
    control.Click(ratioX=ratio_x, ratioY=ratio_y, simulateMove=False, waitTime=0.1)
    return None


def cmd_invoke(automation_id: str, name: str, control_type: str, relative_x=0.5, relative_y=0.5,
               window_title="", class_name="", window_class_name=""):
    try:
        control = _find_control(automation_id, name, control_type, window_title, class_name, window_class_name)
        if not control:
            print(json.dumps({"ok": False, "reason": "not_found"}))
            return
        _approach_control(control, relative_x, relative_y)
        pattern = control.GetInvokePattern() if hasattr(control, "GetInvokePattern") else None
        if pattern and pattern.Invoke(waitTime=0.1):
            print(json.dumps({"ok": True, "mode": "invoke"}))
            return
        # pane/document/text/custom 等通常不支持 Invoke，但可按当前位置点击。
        _click_current_bounds(control, relative_x, relative_y)
        print(json.dumps({"ok": True, "mode": "current-bounds-click"}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}))


def cmd_setvalue(automation_id: str, name: str, control_type: str, text: str,
                 window_title="", class_name="", window_class_name=""):
    try:
        control = _find_control(automation_id, name, control_type, window_title, class_name, window_class_name)
        if not control:
            print(json.dumps({"ok": False, "reason": "not_found"}))
            return
        pattern = control.GetValuePattern() if hasattr(control, "GetValuePattern") else None
        if pattern and pattern.SetValue(text, waitTime=0.1):
            print(json.dumps({"ok": True, "mode": "value"}))
            return
        print(json.dumps({"ok": False, "reason": "value_pattern_unsupported"}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}))


def cmd_toggle(automation_id: str, name: str, control_type: str, relative_x=0.5, relative_y=0.5,
               window_title="", class_name="", window_class_name=""):
    try:
        control = _find_control(automation_id, name, control_type, window_title, class_name, window_class_name)
        if not control:
            print(json.dumps({"ok": False, "reason": "not_found"}))
            return
        _approach_control(control, relative_x, relative_y)
        pattern = control.GetTogglePattern() if hasattr(control, "GetTogglePattern") else None
        if pattern and pattern.Toggle(waitTime=0.1):
            print(json.dumps({"ok": True, "mode": "toggle"}))
            return
        _click_current_bounds(control, relative_x, relative_y)
        print(json.dumps({"ok": True, "mode": "current-bounds-click"}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}))


def cmd_select(automation_id: str, name: str, control_type: str, relative_x=0.5, relative_y=0.5,
               window_title="", class_name="", window_class_name=""):
    try:
        control = _find_control(automation_id, name, control_type, window_title, class_name, window_class_name)
        if not control:
            print(json.dumps({"ok": False, "reason": "not_found"}))
            return
        _approach_control(control, relative_x, relative_y)
        pattern = control.GetSelectionItemPattern() if hasattr(control, "GetSelectionItemPattern") else None
        if pattern and pattern.Select(waitTime=0.1):
            print(json.dumps({"ok": True, "mode": "select"}))
            return
        _click_current_bounds(control, relative_x, relative_y)
        print(json.dumps({"ok": True, "mode": "current-bounds-click"}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}))


def _opt(args, index, default=""):
    return args[index] if len(args) > index else default


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"found": False, "error": "missing command"}))
        return

    cmd = sys.argv[1]
    args = sys.argv[2:]

    if cmd == "inspect" and len(args) >= 2:
        cmd_inspect(int(args[0]), int(args[1]))
    elif cmd == "invoke" and len(args) >= 3:
        # invoke <automationId> <name> <controlType> [relX] [relY] [windowTitle] [className] [windowClassName]
        cmd_invoke(args[0], args[1], args[2],
                   _opt(args, 3, 0.5), _opt(args, 4, 0.5),
                   _opt(args, 5), _opt(args, 6), _opt(args, 7))
    elif cmd == "setvalue" and len(args) >= 4:
        # setvalue <automationId> <name> <controlType> <text> [windowTitle] [className] [windowClassName]
        cmd_setvalue(args[0], args[1], args[2], args[3],
                     _opt(args, 4), _opt(args, 5), _opt(args, 6))
    elif cmd == "toggle" and len(args) >= 3:
        cmd_toggle(args[0], args[1], args[2],
                   _opt(args, 3, 0.5), _opt(args, 4, 0.5),
                   _opt(args, 5), _opt(args, 6), _opt(args, 7))
    elif cmd == "select" and len(args) >= 3:
        cmd_select(args[0], args[1], args[2],
                   _opt(args, 3, 0.5), _opt(args, 4, 0.5),
                   _opt(args, 5), _opt(args, 6), _opt(args, 7))
    else:
        print(json.dumps({"found": False, "error": f"bad command or args: {cmd}"}))


if __name__ == "__main__":
    main()
