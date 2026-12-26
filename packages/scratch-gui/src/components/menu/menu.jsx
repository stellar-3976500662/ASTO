import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

import styles from './menu.css';
import WindowGlyph from '../../lib/asto-glyph.jsx';
import {setLaunchOrigin} from '../../lib/asto-window-registry';

const MenuComponent = ({
    className = '',
    children,
    componentRef,
    place = 'right'
}) => (
    <ul
        className={classNames(
            styles.menu,
            className,
            {
                [styles.left]: place === 'left',
                [styles.right]: place === 'right'
            }
        )}
        ref={componentRef}
    >
        {children}
    </ul>
);

MenuComponent.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    componentRef: PropTypes.func,
    place: PropTypes.oneOf(['left', 'right'])
};


const Submenu = ({children, className, place, ...props}) => (
    <div
        className={classNames(
            styles.submenu,
            className,
            {
                [styles.left]: place === 'left',
                [styles.right]: place === 'right'
            }
        )}
    >
        <MenuComponent
            place={place}
            {...props}
        >
            {children}
        </MenuComponent>
    </div>
);

Submenu.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    place: PropTypes.oneOf(['left', 'right'])
};

const MenuItem = ({
    children,
    className,
    expanded = false,
    icon,
    onClick
}) => {
    // ASTO: 记录被点选项的位置，新弹窗从该处飞出
    const handleClick = e => {
        const rect = e.currentTarget.getBoundingClientRect();
        setLaunchOrigin({x: rect.left + 26, y: rect.top + rect.height / 2});
        if (onClick) onClick(e);
    };
    return (
        <li
            className={classNames(
                styles.menuItem,
                styles.hoverable,
                className,
                {
                    [styles.expanded]: expanded,
                    [styles.withIcon]: !!icon
                }
            )}
            onClick={handleClick}
        >
        {icon ? (
            <span className={styles.menuItemContent}>
                <WindowGlyph kind={icon} size={14} strokeWidth={2} />
                <span className={styles.menuItemText}>{children}</span>
            </span>
        ) : children}
        </li>
    );
};

MenuItem.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    expanded: PropTypes.bool,
    icon: PropTypes.string,
    onClick: PropTypes.func
};


const addDividerClassToFirstChild = (child, id) => (
    child && React.cloneElement(child, {
        className: classNames(
            child.className,
            {[styles.menuSection]: id === 0}
        ),
        key: id
    })
);

const MenuSection = ({children}) => (
    <React.Fragment>{
        React.Children.map(children, addDividerClassToFirstChild)
    }</React.Fragment>
);

MenuSection.propTypes = {
    children: PropTypes.node
};

export {
    MenuComponent as default,
    MenuItem,
    MenuSection,
    Submenu
};
