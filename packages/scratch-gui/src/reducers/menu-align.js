const SET_MENU_ALIGN = 'scratch-gui/menu-align/SET_MENU_ALIGN';

const ALIGN_LEFT = 'left';
const ALIGN_CENTER = 'center';
const STORAGE_KEY = 'asto:menu-align';

const detectAlign = () => {
    try {
        const value = localStorage.getItem(STORAGE_KEY);
        if (value === ALIGN_LEFT || value === ALIGN_CENTER) {
            return value;
        }
    } catch (e) {
        // ignore
    }
    return ALIGN_CENTER;
};

const initialState = {
    align: detectAlign()
};

const reducer = (state = initialState, action) => {
    switch (action.type) {
    case SET_MENU_ALIGN:
        try {
            localStorage.setItem(STORAGE_KEY, action.align);
        } catch (e) {
            // ignore
        }
        return {...state, align: action.align};
    default:
        return state;
    }
};

const setMenuAlign = align => ({
    type: SET_MENU_ALIGN,
    align
});

export {
    reducer as default,
    initialState as menuAlignInitialState,
    setMenuAlign,
    ALIGN_LEFT,
    ALIGN_CENTER
};
