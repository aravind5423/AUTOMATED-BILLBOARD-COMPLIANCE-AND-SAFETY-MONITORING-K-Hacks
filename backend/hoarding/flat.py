"""Small shape questions on flat ground."""


def inside(x: float, y: float, ring: list) -> bool:
    """Count how many edges a line going right crosses. An odd count means inside."""
    found = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            found = not found
    return found
