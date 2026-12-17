from hoarding.fees import yearly_shortfall


def test_demo_board_shortfall():
    # 135 sq m built, 72 sq m licensed: 63 sq m at Rs 6,000.
    assert yearly_shortfall(15, 9, 12, 6) == 378_000


def test_smaller_board_owes_nothing():
    assert yearly_shortfall(8, 4, 12, 6) == 0
