import ast
import json
import sys


def scan(path, source):
    result = {"imports": [], "dynamic": False, "syntax_error": None}
    try:
        tree = ast.parse(source, filename=path)
    except SyntaxError as error:
        result["syntax_error"] = f"{error.msg} at line {error.lineno}"
        return result
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                result["imports"].append([alias.name, 0])
        elif isinstance(node, ast.ImportFrom):
            level = node.level or 0
            if node.module:
                result["imports"].append([node.module, level])
                for alias in node.names:
                    if alias.name != "*":
                        result["imports"].append([f"{node.module}.{alias.name}", level])
            elif level:
                for alias in node.names:
                    if alias.name != "*":
                        result["imports"].append([alias.name, level])
        elif isinstance(node, ast.Call):
            name = None
            if isinstance(node.func, ast.Name):
                name = node.func.id
            elif isinstance(node.func, ast.Attribute):
                name = node.func.attr
            if name in ("__import__", "import_module"):
                result["dynamic"] = True
    return result


def main():
    payload = json.load(sys.stdin)
    sources = payload.get("sources") or {}
    result = {"files": {}, "interpreter": sys.executable, "version": sys.version.split()[0]}
    for relative in payload.get("files", []):
        if relative in sources:
            source = sources[relative]
        else:
            try:
                with open(relative, "r", encoding="utf-8") as handle:
                    source = handle.read()
            except (OSError, UnicodeError) as error:
                result["files"][relative] = {
                    "imports": [],
                    "dynamic": False,
                    "syntax_error": f"cannot read: {error}",
                }
                continue
        result["files"][relative] = scan(relative, source)
    json.dump(result, sys.stdout, sort_keys=True)


if __name__ == "__main__":
    main()
